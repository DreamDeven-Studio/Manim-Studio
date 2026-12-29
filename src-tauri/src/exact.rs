//! One persistent renderer per active project. While busy, only the newest
//! request is retained. Late frames may warm the cache but never replace the UI.
use super::*;
use std::{
    io::Write,
    os::unix::net::UnixStream,
    process::Child,
    thread,
    time::{Duration, Instant},
};
use worker::{binary, kill, packet, stream, Cancel};

#[derive(Default)]
pub struct Exact {
    latest: u64,
    pending: Option<Task>,
    session: Option<Cancel>,
    quality: String,
    last: String,
}
struct Task {
    project: PathBuf,
    scene: String,
    id: u64,
    at: f64,
    mode: String,
    quality: String,
    source: String,
    signature: String,
    key: String,
}
struct Renderer {
    child: Child,
    socket: UnixStream,
    project: PathBuf,
}
impl Drop for Renderer {
    fn drop(&mut self) {
        kill(&mut self.child)
    }
}

pub fn fingerprint(project: &Path, extras: &V) -> Res<String> {
    fn walk(root: &Path, dir: &Path, h: &mut Sha256) -> Res<()> {
        let mut entries = fs::read_dir(dir)?.collect::<std::io::Result<Vec<_>>>()?;
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let p = e.path();
            let rel = p.strip_prefix(root)?.to_string_lossy();
            if matches!(
                e.file_name().to_str(),
                Some(
                    ".history"
                        | ".git"
                        | ".studio-exports"
                        | ".studio-preview"
                        | ".studio-workbench"
                        | "__pycache__"
                        | ".venv"
                        | "node_modules"
                )
            ) {
                continue;
            }
            if rel.starts_with(".studio/")
                && !rel.starts_with(".studio/assets")
                && !rel.starts_with(".studio/ggb")
                && !matches!(
                    &*rel,
                    ".studio/object-keyframes.json" | ".studio/base-transforms.json"
                )
            {
                continue;
            }
            if e.file_type()?.is_symlink() {
                continue;
            }
            if e.file_type()?.is_dir() {
                walk(root, &p, h)?
            } else if e.file_type()?.is_file() {
                h.update(rel.as_bytes());
                let m = e.metadata()?;
                if matches!(
                    p.extension().and_then(|s| s.to_str()),
                    Some("py" | "json" | "yaml" | "yml")
                ) && m.len() < 4 << 20
                {
                    h.update(fs::read(p)?)
                } else {
                    h.update(format!("{}:{:?}", m.len(), m.modified()?))
                }
            }
        }
        Ok(())
    }
    let mut h = Sha256::new();
    h.update(project.as_os_str().as_encoded_bytes());
    h.update(extras.to_string());
    walk(project, project, &mut h)?;
    Ok(format!("{:x}", h.finalize()))
}
impl Renderer {
    fn new(host: &Arc<Studio>, project: &Path, stop: &Cancel) -> Res<Self> {
        let mut cmd = host.command(project, "manimgl_frame_server.py", "exact")?;
        let (mut child, socket) = binary(&mut cmd, "STUDIO_BINARY_FD")?;
        host.watch(child.id(), stop);
        let log = host.clone();
        stream(child.stderr.take().unwrap(), move |s| {
            if !s.contains("pkg_resources") {
                log.log(s)
            }
        });
        let log = host.clone();
        stream(child.stdout.take().unwrap(), move |s| log.log(s));
        let mut r = Renderer {
            child,
            socket,
            project: project.to_owned(),
        };
        r.socket
            .set_read_timeout(Some(Duration::from_millis(200)))?;
        let ready: V = serde_json::from_slice(&packet(&mut r.socket, stop, 4096)?)?;
        if ready["ready"] != true {
            return Err("无法初始化 ManimGL。".into());
        }
        Ok(r)
    }
    fn render(&mut self, t: &Task, stop: &Cancel) -> Res<(Vec<u8>, V)> {
        let dir = t.project.join(".studio-preview");
        let file = dir.join("live-scene.py");
        if fs::read(&file).ok().as_deref() != Some(t.source.as_bytes()) {
            atomic(&file, t.source.as_bytes())?
        }
        let (w, h) = if t.mode == "draft" {
            (512, 288)
        } else {
            match t.quality.as_str() {
                "low" => (854, 480),
                "high" => (1920, 1080),
                "ultra" => (3840, 2160),
                _ => (1280, 720),
            }
        };
        let request = json!({"id":t.id,"project":t.project,"sceneFile":file,"scene":t.scene,"time":t.at,"mode":t.mode,"width":w,"height":h,"cacheSignature":t.signature,"binary":true,"output":dir.join("frame.png")});
        writeln!(
            self.child.stdin.as_mut().ok_or("帧通道不可用。")?,
            "{request}"
        )?;
        let data = packet(&mut self.socket, stop, 40 << 20)?;
        let is_image = data.starts_with(b"\x89PNG\r\n\x1a\n");
        let info: V = if is_image {
            serde_json::from_slice(&packet(&mut self.socket, stop, 2 << 20)?)?
        } else {
            serde_json::from_slice(&data)?
        };
        if info["ok"] != true || !is_image || info["id"] != t.id {
            return Err(info["message"]
                .as_str()
                .unwrap_or("渲染结果无效。")
                .to_owned()
                .into());
        }
        Ok((data, info))
    }
}
impl Studio {
    pub(super) fn stop_exact(&self) {
        let mut s = self.exact.lock().unwrap();
        s.pending = None;
        s.latest += 1;
        self.exact_wake.notify_all();
        if let Some(stop) = s.session.take() {
            stop.cancel()
        }
    }
    pub(super) fn quality(&self, q: &str) {
        self.exact.lock().unwrap().quality = q.into()
    }
    pub(super) fn seek(self: &Arc<Self>, a: &V) -> Res<V> {
        let project = self.project()?;
        let scene = name(text(&a[0]))?.to_owned();
        let at = num(&a[1]).max(0.);
        let source = a[2].as_str().ok_or("找不到场景源码。")?.to_owned();
        if ce::source_is_ce(&source) {
            return Ok(
                json!({"ok":false,"code":"COMMUNITY_SCENE","message":"该工程使用 Manim CE，请使用视频预览。"}),
            );
        }
        if let Some(problem) = library::blocked(&project, &source, &scene)? {
            return Ok(problem);
        }
        let mode = if a[3] == "draft" { "draft" } else { "exact" }.to_owned();
        let (id, quality) = {
            let mut s = self.exact.lock().unwrap();
            s.latest += 1;
            (s.latest, s.quality.clone())
        };
        let sig = fingerprint(
            &project,
            &json!([
                scene,
                hash(&source),
                quality,
                mode,
                self.settings.read().unwrap()["videoFont"]
            ]),
        )?;
        let key = format!("frame-{sig}-{at:.7}");
        let mut s = self.exact.lock().unwrap();
        if s.latest != id {
            return Ok(json!({"ok":true,"superseded":true}));
        }
        let clear = s.last != sig;
        s.last = sig.clone();
        s.pending = None;
        self.emit("studio:exact-frame",json!({"status":"rendering","requestId":id,"mode":mode,"time":at,"clear":clear,"url":null,"message":"正在计算当前帧…"}));
        if let Some(url) = self.media.cached(&key) {
            self.emit("studio:exact-frame",json!({"status":"ready","requestId":id,"mode":mode,"time":at,"cachedTime":at,"renderMs":0,"url":url,"message":"已读取缓存帧"}));
            return Ok(json!({"ok":true,"cached":true,"url":url}));
        }
        let issue = self.storage_issue();
        if !issue.is_empty() {
            self.emit(
                "studio:exact-frame",
                json!({"status":"failed","requestId":id,"mode":mode,"time":at,"message":issue}),
            );
            return Ok(json!({"ok":false,"code":"LOW_STORAGE","message":issue}));
        }
        s.pending = Some(Task {
            project,
            scene,
            id,
            at,
            mode,
            quality,
            source,
            signature: sig,
            key,
        });
        if s.session.as_ref().is_none_or(|t| t.stopped()) {
            let token = Cancel::default();
            s.session = Some(token.clone());
            let host = self.clone();
            thread::spawn(move || host.frame_loop(token));
        }
        self.exact_wake.notify_all();
        Ok(json!({"ok":true,"requestId":id}))
    }
    fn frame_loop(self: Arc<Self>, stop: Cancel) {
        let mut worker: Option<Renderer> = None;
        loop {
            let t = {
                let state = self.exact.lock().unwrap();
                let (mut state, _) = self
                    .exact_wake
                    .wait_timeout_while(state, Duration::from_secs(25), |s| {
                        s.pending.is_none() && !stop.stopped()
                    })
                    .unwrap();
                if stop.stopped() {
                    return;
                }
                let Some(task) = state.pending.take() else {
                    state.session = None;
                    return;
                };
                task
            };
            let start = Instant::now();
            let result = (|| -> Res<(Vec<u8>, V)> {
                if worker.as_ref().is_none_or(|r| r.project != t.project) {
                    worker = Some(Renderer::new(&self, &t.project, &stop)?);
                }
                worker.as_mut().unwrap().render(&t, &stop)
            })();
            if stop.stopped() {
                let mut state = self.exact.lock().unwrap();
                if state
                    .session
                    .as_ref()
                    .is_some_and(|v| Arc::ptr_eq(v, &stop))
                {
                    state.session = None;
                    state.pending = None;
                    self.emit("studio:exact-frame",json!({"status":"failed","requestId":state.latest,"mode":t.mode,"time":t.at,"message":stop.message()}));
                }
                return;
            }
            let mut info =
                json!({"requestId":t.id,"time":t.at,"mode":t.mode,"url":null,"renderMs":0});
            match result {
                Ok((data, m)) => {
                    if !t.project.join(".studio-preview/project-cover.png").exists()
                        && t.mode == "exact"
                        && self.project().ok().as_ref() == Some(&t.project)
                    {
                        let _ = atomic(&t.project.join(".studio-preview/project-cover.png"), &data);
                    }
                    let url = self.media.bytes(t.key, "image/png", data);
                    merge(
                        &mut info,
                        &json!({"status":"ready","renderMs":m["renderMs"],"latencyMs":start.elapsed().as_secs_f64()*1000.,"url":url,"message":format!("ManimGL · {} ms",m["renderMs"])}),
                    );
                }
                Err(e) => {
                    worker = None;
                    merge(
                        &mut info,
                        &json!({"status":"failed","message":e.to_string()}),
                    )
                }
            }
            let s = self.exact.lock().unwrap();
            if s.latest == t.id && !stop.stopped() {
                self.emit("studio:exact-frame", info)
            }
        }
    }
}
