//! Windows host services. Only IPC metadata travels through the environment.
use super::*;
use std::{
    collections::HashMap,
    io::Read,
    net::TcpListener,
    os::windows::process::CommandExt,
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::CloseHandle,
    Security::Credentials::*,
    System::{ProcessStatus::*, SystemInformation::*, Threading::*},
};
pub type FrameStream = std::net::TcpStream;
pub trait WorkerCommand {
    fn process_group(&mut self, _: i32) -> &mut Self;
}
impl WorkerCommand for Command {
    fn process_group(&mut self, _: i32) -> &mut Self {
        self.creation_flags(CREATE_NO_WINDOW)
    }
}
fn system(exe: &str) -> PathBuf {
    PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()))
        .join("System32")
        .join(exe)
}
pub fn locate(exe: &str) -> Option<PathBuf> {
    if exe == "powershell" {
        return Some(system("WindowsPowerShell/v1.0/powershell.exe")).filter(|p| p.is_file());
    }
    let mut dirs: Vec<_> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .filter(|p| p.is_absolute())
        .collect();
    if let Some(dir) = std::env::var_os("LOCALAPPDATA") {
        let root = PathBuf::from(dir);
        dirs.insert(0, root.join("Programs/Python/Python311"));
        dirs.push(root.join("Microsoft/WinGet/Links"));
    }
    if let Some(dir) = std::env::var_os("ProgramFiles") {
        dirs.push(PathBuf::from(dir).join("Python311"))
    }
    let exe = if exe == "python3.11" { "python" } else { exe };
    dirs.into_iter()
        .filter(|p| !p.ends_with("WindowsApps"))
        .map(|p| p.join(format!("{exe}.exe")))
        .find(|p| p.is_file())
}
pub fn kill_tree(pid: u32) {
    let _ = Command::new(system("taskkill.exe"))
        .args(["/T", "/F", "/PID", &pid.to_string()])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}
pub fn binary(cmd: &mut Command, _: &str) -> Res<(Child, FrameStream)> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    listener.set_nonblocking(true)?;
    let token = Uuid::new_v4().simple().to_string();
    let mut child = cmd
        .env(
            "STUDIO_FRAME_PORT",
            listener.local_addr()?.port().to_string(),
        )
        .env("STUDIO_FRAME_TOKEN", &token)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(15) {
        if let Ok((mut socket, _)) = listener.accept() {
            let mut auth = [0u8; 32];
            if socket
                .set_read_timeout(Some(Duration::from_millis(500)))
                .is_ok()
                && socket.read_exact(&mut auth).is_ok()
                && auth == token.as_bytes()
            {
                return Ok((child, socket));
            }
        }
        if child.try_wait()?.is_some() {
            let mut err = String::new();
            if let Some(stderr) = child.stderr.take() {
                let _ = stderr.take(4096).read_to_string(&mut err);
            }
            return Err(format!("预览启动失败 {err}").into());
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    worker::kill(&mut child);
    Err("预览通道连接超时".into())
}
fn memory() -> MEMORYSTATUSEX {
    let mut m = MEMORYSTATUSEX::default();
    m.dwLength = std::mem::size_of_val(&m) as u32;
    unsafe {
        GlobalMemoryStatusEx(&mut m);
    }
    m
}
pub fn physical_memory() -> u64 {
    memory().ullTotalPhys.max(1 << 30)
}
pub fn swapped_bytes() -> Option<u64> {
    None
}
pub fn sample(ids: impl Iterator<Item = u32>) -> Option<HashMap<u32, u64>> {
    let mut result = HashMap::new();
    for pid in ids {
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid);
            if handle.is_null() {
                continue;
            }
            let mut counters = PROCESS_MEMORY_COUNTERS::default();
            let ok = GetProcessMemoryInfo(
                handle,
                &mut counters,
                std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            );
            CloseHandle(handle);
            if ok != 0 {
                result.insert(pid, counters.WorkingSetSize as u64);
            }
        }
    }
    Some(result)
}
fn target(service: &str, id: &str) -> Vec<u16> {
    format!("{service}/{id}")
        .encode_utf16()
        .chain([0])
        .collect()
}
pub fn get_generic_password(service: &str, id: &str) -> std::io::Result<Vec<u8>> {
    let mut p = std::ptr::null_mut();
    unsafe {
        if CredReadW(target(service, id).as_ptr(), CRED_TYPE_GENERIC, 0, &mut p) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        let bytes = if (*p).CredentialBlobSize == 0 {
            Vec::new()
        } else {
            std::slice::from_raw_parts((*p).CredentialBlob, (*p).CredentialBlobSize as usize)
                .to_vec()
        };
        CredFree(p.cast());
        Ok(bytes)
    }
}
pub fn set_generic_password(service: &str, id: &str, key: &[u8]) -> std::io::Result<()> {
    let mut name = target(service, id);
    let mut value = key.to_vec();
    let c = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: name.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        CredentialBlob: value.as_mut_ptr(),
        CredentialBlobSize: value.len() as u32,
        ..Default::default()
    };
    if unsafe { CredWriteW(&c, 0) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}
pub fn delete_generic_password(service: &str, id: &str) -> std::io::Result<()> {
    if unsafe { CredDeleteW(target(service, id).as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
        let e = std::io::Error::last_os_error();
        if e.raw_os_error() != Some(1168) {
            return Err(e);
        }
    }
    Ok(())
}
