use super::*;
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read},
    process::{Child, Command, ExitStatus, Stdio},
    sync::OnceLock,
    thread,
    time::{Duration, Instant},
};
/// Only the first stop request owns the outcome. A resource stop is a
/// recoverable failure, while a manual stop should not trigger an error toast.
#[derive(Default)]
pub struct Cancellation(OnceLock<Reason>);
enum Reason {
    User,
    Resource(&'static str),
}
pub type Cancel = Arc<Cancellation>;
impl Cancellation {
    pub fn cancel(&self) {
        let _ = self.0.set(Reason::User);
    }
    fn interrupt(&self, message: &'static str) -> bool {
        self.0.set(Reason::Resource(message)).is_ok()
    }
    pub fn stopped(&self) -> bool {
        self.0.get().is_some()
    }
    pub fn failure(&self) -> Option<&'static str> {
        match self.0.get() {
            Some(Reason::Resource(message)) => Some(*message),
            _ => None,
        }
    }
    pub fn message(&self) -> &'static str {
        self.failure().unwrap_or("操作已取消。")
    }
}

struct Job {
    token: Cancel,
    key: Option<String>,
}
#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, Job>>);
impl Jobs {
    pub fn start(&self, name: &str, replace: bool) -> Res<Cancel> {
        self.begin(name, replace, None)?
            .ok_or_else(|| "该任务仍在运行。".into())
    }
    /// Repeated requests for the same movie share the current render. A
    /// different signature supersedes it, and a late exit cannot remove a
    /// newer entry.
    pub fn begin(&self, name: &str, replace: bool, key: Option<&str>) -> Res<Option<Cancel>> {
        let mut jobs = self.0.lock().unwrap();
        if let Some(job) = jobs.get(name) {
            if !replace {
                return Err("该任务仍在运行。".into());
            }
            if key.is_some() && key == job.key.as_deref() && !job.token.stopped() {
                return Ok(None);
            }
            job.token.cancel()
        }
        let token = Cancel::default();
        jobs.insert(
            name.to_owned(),
            Job {
                token: token.clone(),
                key: key.map(str::to_owned),
            },
        );
        Ok(Some(token))
    }
    pub fn cancel(&self, name: &str) {
        if let Some(job) = self.0.lock().unwrap().get(name) {
            job.token.cancel()
        }
    }
    pub fn stop(&self, name: &str) {
        if let Some(job) = self.0.lock().unwrap().remove(name) {
            job.token.cancel()
        }
    }
    pub fn all(&self) {
        for (_, job) in self.0.lock().unwrap().drain() {
            job.token.cancel()
        }
    }
    /// True when this is still the registered job, including when resource
    /// pressure requested cancellation. Superseded or stopped jobs are stale.
    pub fn done(&self, name: &str, cancel: &Cancel) -> bool {
        let mut map = self.0.lock().unwrap();
        if map
            .get(name)
            .is_some_and(|job| Arc::ptr_eq(&job.token, cancel))
        {
            map.remove(name);
            true
        } else {
            false
        }
    }
    pub fn active(&self, name: &str) -> bool {
        self.0.lock().unwrap().contains_key(name)
    }
}
#[cfg(windows)]
pub use crate::windows::{binary, locate, FrameStream};
#[cfg(windows)]
use crate::windows::{physical_memory, sample, swapped_bytes, WorkerCommand};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(target_os = "macos")]
pub fn locate(exe: &str) -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    [
        home.join("Library/TinyTeX/bin/universal-darwin"),
        home.join(".local/bin"),
        "/opt/homebrew/bin".into(),
        "/usr/local/bin".into(),
        "/Library/TeX/texbin".into(),
        "/usr/bin".into(),
        "/bin".into(),
    ]
    .into_iter()
    .chain(std::env::split_paths(
        &std::env::var_os("PATH").unwrap_or_default(),
    ))
    .map(|d| d.join(exe))
    .find(|p| p.is_file())
}
pub fn stream<R: Read + Send + 'static>(
    r: R,
    mut f: impl FnMut(&str) + Send + 'static,
) -> thread::JoinHandle<String> {
    thread::spawn(move || {
        let mut buf = Vec::new();
        let mut out = String::new();
        let mut lines = BufReader::new(r);
        loop {
            buf.clear();
            match lines.by_ref().take(2 << 20).read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                _ => {
                    let text = String::from_utf8_lossy(&buf);
                    for line in text.split(['\n', '\r']).filter(|s| !s.is_empty()) {
                        f(line);
                    }
                    out.push_str(&text);
                    if out.len() > 16 << 20 {
                        out.clear()
                    }
                }
            }
        }
        out
    })
}
pub fn kill(child: &mut Child) {
    if child.try_wait().ok().flatten().is_none() {
        // All managed workers are leaders of private process groups. Stop
        // the associated encoders as well, never the editor's group.
        #[cfg(windows)]
        crate::windows::kill_tree(child.id());
        #[cfg(target_os = "macos")]
        unsafe {
            if libc::getpgid(child.id() as _) == child.id() as i32 {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}
pub fn wait(child: &mut Child, token: &Cancel, limit: u64) -> Res<ExitStatus> {
    let start = Instant::now();
    loop {
        if token.stopped() {
            kill(child);
            return Err(token.message().into());
        }
        if start.elapsed().as_secs() > limit {
            kill(child);
            return Err("任务超时，已停止。".into());
        }
        if let Some(status) = child.try_wait()? {
            return Ok(status);
        }
        thread::sleep(Duration::from_millis(18))
    }
}
pub fn capture(cmd: &mut Command, input: Vec<u8>, token: &Cancel, limit: u64) -> Res<String> {
    let mut child = cmd
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdin = child.stdin.take().unwrap();
    thread::spawn(move || {
        let _ = stdin.write_all(&input);
    });
    let out = stream(child.stdout.take().unwrap(), |_| {});
    let err = stream(child.stderr.take().unwrap(), |_| {});
    let status = wait(&mut child, token, limit)?;
    let result = out.join().unwrap_or_default();
    let error = err.join().unwrap_or_default();
    if !status.success() {
        let detail = if error.trim().is_empty() {
            result.trim()
        } else {
            error.trim()
        };
        let tail = detail
            .chars()
            .rev()
            .take(2400)
            .collect::<String>()
            .chars()
            .rev()
            .collect::<String>();
        return Err(format!("{status} {tail}").into());
    }
    Ok(result)
}
impl Studio {
    #[cfg(windows)]
    pub(super) fn python(&self) -> Option<PathBuf> {
        let root = std::env::var_os("MANIM_STUDIO_RUNTIME_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|| self.home.join("runtime"));
        let env = root.join("venv");
        let py = env.join("Scripts/python.exe");
        (py.is_file() && env.join("Lib/site-packages/manimlib").is_dir()).then_some(py)
    }
    #[cfg(target_os = "macos")]
    pub(super) fn python(&self) -> Option<PathBuf> {
        let support = PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support");
        let paths = [
            self.home.join("runtime"),
            self.runtime.parent()?.join(".runtime"),
            support.join("Manim Studio Rust/runtime"),
            support.join("manim-studio/runtime"),
        ];
        std::env::var_os("MANIM_STUDIO_RUNTIME_ROOT")
            .map(PathBuf::from)
            .into_iter()
            .chain(paths)
            .filter(|dir| {
                dir.join("venv/lib/python3.11/site-packages/manimlib")
                    .is_dir()
            })
            .map(|dir| dir.join("venv/bin/python3"))
            .find(|p| p.is_file())
    }
    fn rendering_space(&self) -> Space {
        // The data and temporary directories may reside on different volumes.
        let volumes = [&self.home, &std::env::temp_dir()].map(|p| fs2::available_space(p).ok());
        rendering_space(volumes)
    }
    pub(super) fn light_rendering(&self) -> bool {
        self.rendering_space() != Space::Normal
    }
    pub(super) fn storage_issue(&self) -> String {
        match self.rendering_space() {
            Space::Blocked(free) => format!(
                "磁盘剩余 {:.1} GiB，预览和导出需至少 4 GiB。",
                free as f64 / 1073741824.
            ),
            _ => String::new(),
        }
    }
    pub(super) fn command(&self, project: &Path, script: &str, kind: &str) -> Res<Command> {
        let python = self
            .python()
            .or_else(|| locate("python3.11"))
            .ok_or("找不到 Python 3.11。")?;
        let data = self.home.join("runtime-data");
        let tmp = data.join("temp");
        let mpl = data.join("matplotlib");
        fs::create_dir_all(&tmp)?;
        fs::create_dir_all(&mpl)?;
        if let Some(home) = std::env::var_os("HOME") {
            let old=PathBuf::from(home).join("Library/Application Support/manim-studio/runtime-data/matplotlib-live/fontlist-v3.11.0.json");
            let current = mpl.join("fontlist-v3.11.0.json");
            if !current.exists() && old.is_file() {
                if let Ok(bytes) = fs::read(old) {
                    let _ = atomic(&current, &bytes);
                }
            }
        }
        let mut paths = vec![python.parent().unwrap().to_owned()];
        for exe in ["ffmpeg", "latex", "dvisvgm", "codex"] {
            if let Some(file) = locate(exe) {
                paths.push(file.parent().unwrap().to_owned())
            }
        }
        paths.extend(std::env::split_paths(
            &std::env::var_os("PATH").unwrap_or_default(),
        ));
        let mut cmd = Command::new(python);
        cmd.current_dir(project)
            .arg("-u")
            .arg(self.runtime.join(script))
            .process_group(0)
            .env("PYTHONUTF8", "1")
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .env("PYTHONNOUSERSITE", "1")
            .env(
                "PYTHONPATH",
                std::env::join_paths([self.runtime.as_path(), project])?,
            )
            .env("PATH", std::env::join_paths(paths)?)
            .env("MPLCONFIGDIR", mpl)
            .env("XDG_CACHE_HOME", data.join("cache"))
            .env("MANIM_STUDIO_CACHE_DIR", data.join("manim-studio-cache"))
            .env("MANIM_STUDIO_RENDER_SLOTS", data.join("slots"))
            .env("MANIM_STUDIO_WORKER", kind)
            .env("TMPDIR", &tmp)
            .env("TMP", &tmp)
            .env("TEMP", &tmp)
            .env(
                "MANIM_STUDIO_FONT_HELPER",
                self.runtime.join("studio_fonts.py"),
            )
            .env("MANIM_STUDIO_FONTS", self.home.join("fonts/runtime.json"))
            .env("STUDIO_EMBEDDED", "1");
        Ok(cmd)
    }
    pub(super) fn helper(&self, script: &str, input: &V) -> Res<V> {
        let dir = self.project().unwrap_or_else(|_| self.home.clone());
        let out = capture(
            &mut self.command(&dir, script, "analysis")?,
            serde_json::to_vec(input)?,
            &Cancel::default(),
            15,
        )?;
        Ok(serde_json::from_str(out.trim())?)
    }
    pub(super) fn config(&self) -> V {
        let mut c = self.settings.read().unwrap().clone();
        if let Some(cfg) = c.as_object_mut() {
            for key in ["apiKey", "apiKeyEncrypted", "configuredServices"] {
                cfg.remove(key);
            }
        }
        let python = self.python();
        let css = self.font_css(text(&c["uiFont"])).unwrap_or_default();
        merge(
            &mut c,
            &json!({"projectName":self.active(),"projectPath":self.project().ok(),"uiFontCss":css,
            "runtimeReady":python.is_some(),"latexReady":locate("latex").is_some()&&locate("dvisvgm").is_some(),
            "manimglPath":python.and_then(|p|p.parent().map(|p|p.join(if cfg!(windows){"manimgl.exe"}else{"manimgl"}))),"codexPath":locate("codex"),"candidate":false}),
        );
        c
    }
    pub(super) fn inspect(&self) -> V {
        let mut missing = vec![];
        if self.python().is_none() {
            missing.push("ManimGL 1.7.2")
        }
        if locate("ffmpeg").is_none() || locate("ffprobe").is_none() {
            missing.push("FFmpeg")
        }
        let ready = missing.is_empty();
        let optional: Vec<_> = ["latex", "dvisvgm"]
            .into_iter()
            .filter(|s| locate(s).is_none())
            .collect();
        json!({"supported":true,"state":if ready{"ready"}else{"missing"},"missing":missing,"optionalMissing":optional,"components":["ManimGL","Python 3.11","ModernGL","Pango"],"id":if cfg!(windows){"windows-runtime"}else{"mac-runtime"},
            "location":self.python().unwrap_or_else(||self.home.join("runtime")),"available":self.python().is_none()&&["python3.11","ffmpeg","ffprobe","pkg-config"].iter().filter(|t|!cfg!(windows)||**t!="pkg-config").all(|tool|locate(tool).is_some()),
            "size":0,"unpackedSize":0,"message":if ready{"动画环境已就绪"}else if cfg!(windows){"请安装 Python 3.11 和 FFmpeg（含 FFprobe），再准备运行环境。"}else{"需要 Python 3.11、Pango、pkg-config 和 FFmpeg。请准备依赖后安装运行库。"}})
    }
    pub(super) fn install(&self) -> Res<V> {
        if self.python().is_some() {
            return Ok(self.inspect());
        }
        let token = self.jobs.start("setup", false)?;
        let mut status = self.inspect();
        status["state"] = json!("installing");
        status["message"] = json!("正在创建独立 Python 环境…");
        self.emit("studio:runtime-status", status);
        let root = self.home.join("runtime");
        let result = (|| -> Res<()> {
            if root.exists() {
                return Err("已有运行库目录，请先检查原有安装。".into());
            }
            let python = locate("python3.11").ok_or("需要安装 Python 3.11")?;
            let mut cmd = Command::new(python);
            cmd.arg(self.runtime.join(if cfg!(windows) {
                "setup-windows-runtime.py"
            } else {
                "setup-mac-runtime.py"
            }))
            .arg("--runtime-root")
            .arg(&root);
            if let Err(e) = capture(&mut cmd, vec![], &token, 1800) {
                if root.exists() {
                    fs::rename(
                        &root,
                        self.home.join(format!("runtime-incomplete-{}", now())),
                    )?;
                }
                return Err(e);
            }
            Ok(())
        })();
        self.jobs.done("setup", &token);
        let mut status = self.inspect();
        if let Err(e) = result {
            status["state"] = json!("error");
            status["message"] = if token.stopped() {
                json!("已取消准备。")
            } else {
                json!(e.to_string())
            }
        }
        self.emit("studio:runtime-status", status.clone());
        Ok(status)
    }
}
#[cfg(target_os = "macos")]
use std::os::fd::AsRawFd;
#[cfg(target_os = "macos")]
pub use std::os::unix::net::UnixStream as FrameStream;
/// IPC channel dedicated to image bytes. Standard streams remain available for
/// arbitrary user code, progress and diagnostics.
#[cfg(target_os = "macos")]
pub fn binary(cmd: &mut Command, var: &str) -> Res<(Child, FrameStream)> {
    let (rx, tx) = FrameStream::pair()?;
    let fd = tx.as_raw_fd();
    cmd.env(var, fd.to_string())
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Only the child's end of this socket is inherited. No allocating calls
    // are permitted between fork and exec.
    unsafe {
        cmd.pre_exec(move || {
            if libc::fcntl(fd, libc::F_SETFD, 0) == -1 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    Ok((cmd.spawn()?, rx))
}
pub fn packet(r: &mut FrameStream, token: &Cancel, limit: usize) -> Res<Vec<u8>> {
    let start = Instant::now();
    let mut read = |mut bytes: &mut [u8]| -> Res<()> {
        while !bytes.is_empty() {
            if token.stopped() {
                return Err("已停止预览。".into());
            }
            if start.elapsed().as_secs() > 90 {
                return Err("帧渲染超时。".into());
            }
            match r.read(bytes) {
                Ok(0) => return Err("帧通道已关闭。".into()),
                Ok(n) => bytes = &mut bytes[n..],
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock
                            | std::io::ErrorKind::TimedOut
                            | std::io::ErrorKind::Interrupted
                    ) => {}
                Err(e) => return Err(e.into()),
            }
        }
        Ok(())
    };
    let mut header = [0; 4];
    read(&mut header)?;
    let len = u32::from_be_bytes(header) as usize;
    if !(2..=limit).contains(&len) {
        return Err("帧长度异常。".into());
    }
    let mut data = vec![0; len];
    read(&mut data)?;
    Ok(data)
}

#[cfg(target_os = "macos")]
fn swapped_bytes() -> Option<u64> {
    // macOS xsw_usage begins with xsu_total, xsu_avail and xsu_used.
    let mut data = [0u64; 8];
    let mut len = std::mem::size_of_val(&data);
    let status = unsafe {
        libc::sysctlbyname(
            c"vm.swapusage".as_ptr(),
            data.as_mut_ptr().cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    if status == 0 && len >= 24 {
        Some(data[2])
    } else {
        None
    }
}
// One sampler per studio. Entries are weak: observing a renderer cannot
// extend its lifetime. A job token, not a raw PID, owns cancellation.
#[derive(Default)]
pub(super) struct Monitor {
    active: bool,
    roots: HashMap<u32, std::sync::Weak<Cancellation>>,
}
#[cfg(test)]
impl Monitor {
    pub(super) fn root_processes(&self) -> Vec<u32> {
        self.roots.keys().copied().collect()
    }
}
#[cfg(target_os = "macos")]
fn physical_memory() -> u64 {
    let mut memory = 0u64;
    let mut size = std::mem::size_of_val(&memory);
    // SAFETY: sysctl writes at most the supplied size into a u64 buffer.
    let code = unsafe {
        libc::sysctlbyname(
            c"hw.memsize".as_ptr(),
            (&mut memory as *mut u64).cast(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    if code == 0 && memory > 0 {
        memory
    } else {
        24 << 30
    }
}
#[derive(Debug, PartialEq, Eq)]
enum Pressure {
    Clear,
    Disk,
    Swap,
    Largest(u32),
}
fn pressure(
    light: bool,
    physical: u64,
    groups: &[(u32, u64)],
    swap_growth: u64,
    low_disk: bool,
) -> Pressure {
    if low_disk {
        return Pressure::Disk;
    }
    if swap_growth > if light { 256 << 20 } else { 1 << 30 } {
        return Pressure::Swap;
    }
    let max_single = (physical / 100 * 22).min(if light { 1280 << 20 } else { 5 << 30 });
    let max_total = (physical / 100 * 36).min(if light { 1792 << 20 } else { 8 << 30 });
    let total = groups.iter().map(|g| g.1).sum::<u64>();
    if let Some(&(pid, rss)) = groups.iter().max_by_key(|g| g.1) {
        if rss > max_single || total > max_total {
            return Pressure::Largest(pid);
        }
    }
    Pressure::Clear
}
#[cfg(target_os = "macos")]
fn sample() -> Option<HashMap<u32, u64>> {
    let output = Command::new("/bin/ps")
        .args(["-axo", "pgid=,rss="])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let mut groups = HashMap::<u32, u64>::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let mut parts = line.split_whitespace();
        if let (Some(id), Some(kb)) = (
            parts.next().and_then(|v| v.parse::<u32>().ok()),
            parts.next().and_then(|v| v.parse::<u64>().ok()),
        ) {
            *groups.entry(id).or_default() += kb * 1024;
        }
    }
    Some(groups)
}
impl Studio {
    pub(super) fn watch(self: &Arc<Self>, pid: u32, token: &Cancel) {
        let mut monitor = self.workers.lock().unwrap();
        monitor.roots.insert(pid, Arc::downgrade(token));
        if monitor.active {
            return;
        }
        monitor.active = true;
        drop(monitor);
        let weak = Arc::downgrade(self);
        let initial = swapped_bytes();
        thread::spawn(move || {
            let total = physical_memory();
            while let Some(host) = weak.upgrade() {
                let light = host.light_rendering();
                let captured = {
                    let mut state = host.workers.lock().unwrap();
                    state
                        .roots
                        .retain(|_, token| token.upgrade().is_some_and(|c| !c.stopped()));
                    if state.roots.is_empty() {
                        state.active = false;
                        return;
                    }
                    state.roots.clone()
                };
                drop(host);
                thread::sleep(Duration::from_millis(if light { 450 } else { 1000 }));
                let Some(host) = weak.upgrade() else { return };
                #[cfg(target_os = "macos")]
                let reading = sample();
                #[cfg(windows)]
                let reading = sample(captured.keys().copied());
                let growth = initial
                    .zip(swapped_bytes())
                    .map_or(0, |(start, current)| current.saturating_sub(start));
                let disk = !host.storage_issue().is_empty();
                let mut state = host.workers.lock().unwrap();
                let mut values = Vec::new();
                for (pid, token) in captured {
                    if !state.roots.get(&pid).is_some_and(|now| now.ptr_eq(&token)) {
                        continue;
                    }
                    let Some(stats) = &reading else { continue };
                    if let Some(&rss) = stats.get(&pid) {
                        values.push((pid, rss))
                    } else {
                        state.roots.remove(&pid);
                    }
                }
                let cause = pressure(light, total, &values, growth, disk);
                if cause != Pressure::Clear {
                    let message = match cause {
                        Pressure::Swap => "系统交换内存增长过快，已停止渲染。请稍后重试。",
                        Pressure::Disk => "可用空间已低于渲染要求。请腾出空间后重试。",
                        _ => "渲染任务超出内存上限。请降低画质后重试。",
                    };
                    let mut stopped = false;
                    for (&pid, token) in &state.roots {
                        if matches!(cause,Pressure::Largest(worst) if worst!=pid) {
                            continue;
                        }
                        if let Some(flag) = token.upgrade() {
                            stopped |= flag.interrupt(message);
                        }
                    }
                    drop(state);
                    if stopped {
                        host.log(message);
                        host.exact_wake.notify_all();
                    }
                }
            }
        });
    }
}

#[test]
fn pressure_boundaries() {
    let mb = 1u64 << 20;
    let gb = 1u64 << 30;
    assert_eq!(
        pressure(true, 16 * gb, &[(2, 1280 * mb)], 256 * mb, false),
        Pressure::Clear
    );
    assert_eq!(
        pressure(true, 16 * gb, &[(2, 1280 * mb + 1)], 0, false),
        Pressure::Largest(2)
    );
    assert_eq!(
        pressure(true, 16 * gb, &[(3, 990 * mb), (5, 820 * mb)], 0, false),
        Pressure::Largest(3)
    );
    assert_eq!(
        pressure(true, 4 * gb, &[(42, 925 * mb)], 0, false),
        Pressure::Largest(42)
    );
    assert_eq!(
        pressure(false, 24 * gb, &[(18, 5 * gb), (2, 3 * gb)], gb, false),
        Pressure::Clear
    );
    assert_eq!(
        pressure(false, 24 * gb, &[(18, 5 * gb), (2, 3 * gb + 1)], gb, false),
        Pressure::Largest(18)
    );
    assert_eq!(
        pressure(true, 16 * gb, &[(1, mb)], 256 * mb + 1, false),
        Pressure::Swap
    );
    assert_eq!(
        pressure(false, 16 * gb, &[(1, mb)], 0, true),
        Pressure::Disk
    );
}

#[derive(Debug, PartialEq)]
enum Space {
    Normal,
    Constrained,
    Blocked(u64),
}

fn rendering_space(volumes: [Option<u64>; 2]) -> Space {
    match volumes.into_iter().flatten().min() {
        Some(free) if free < 4 << 30 => Space::Blocked(free),
        Some(free) if free >= 16 << 30 => Space::Normal,
        _ => Space::Constrained,
    }
}

#[test]
fn storage_limits() {
    let gb = 1_u64 << 30;
    for (free, expected) in [
        (4 * gb - 1, Space::Blocked(4 * gb - 1)),
        (4 * gb, Space::Constrained),
        (16 * gb - 1, Space::Constrained),
        (16 * gb, Space::Normal),
    ] {
        assert_eq!(rendering_space([Some(free), Some(20 * gb)]), expected);
        assert_eq!(rendering_space([Some(20 * gb), Some(free)]), expected);
        assert_eq!(rendering_space([None, Some(free)]), expected);
    }
    assert_eq!(rendering_space([None, None]), Space::Constrained);
}

#[test]
fn first_stop_decides_whether_the_ui_should_offer_retry() {
    let job = Cancel::default();
    assert!(!job.stopped());
    assert!(job.interrupt("memory"));
    job.cancel();
    assert!(job.stopped());
    assert_eq!(job.failure(), Some("memory"));
    assert_eq!(job.message(), "memory");
    let normal = Cancel::default();
    normal.cancel();
    assert!(normal.stopped());
    assert!(!normal.interrupt("disk"));
    assert_eq!(normal.failure(), None);
}
