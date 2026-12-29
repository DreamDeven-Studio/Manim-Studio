//! Interactive playback, requests to the scene and frame flow control.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    collections::HashMap,
    sync::{atomic::Ordering, mpsc},
    thread,
    time::{Duration, Instant},
};
use worker::{binary, packet, stream, wait};
fn id() -> String {
    Uuid::new_v4().to_string()
}
#[derive(Default)]
pub struct Live {
    run: Option<Run>,
    shortcuts: V,
    mode: String,
    visible: Option<bool>,
    pub checkpoint: Option<(String, String)>,
    pub responses: HashMap<String, mpsc::SyncSender<V>>,
}
struct Run {
    id: String,
    exited: mpsc::Receiver<()>,
    scene: String,
    project: String,
    quality: String,
    source: String,
    file: PathBuf,
    control: V,
    at: f64,
    start: f64,
    range: V,
    complete: bool,
    poster: Option<Arc<Vec<u8>>>,
    record_poster: bool,
    input: u64,
    frame: u64,
    waiting: Option<Instant>,
    next: Option<Vec<u8>>,
}
impl Run {
    fn control(&mut self, changes: V) -> Res<()> {
        merge(&mut self.control, &changes);
        self.control["updatedAt"] = json!(now());
        atomic(&self.file, &serde_json::to_vec(&self.control)?)
    }
    fn state(&self) -> V {
        json!({"running":true,"paused":self.control["paused"],"completed":self.complete,"time":self.at,
          "exporting":false,"sceneName":self.scene,"quality":self.quality})
    }
    fn time(&self) -> V {
        json!({"time":self.at,"startTime":self.start,"runId":self.id})
    }
    fn frame(&mut self, host: &Studio, jpeg: Vec<u8>) {
        if self
            .waiting
            .is_some_and(|t| t.elapsed() < Duration::from_secs(1))
        {
            self.next = Some(jpeg);
            return;
        }
        self.next = None;
        self.frame += 1;
        let seq = self.frame;
        if seq == 1 {
            host.emit("studio:preview-status",json!({"embedded":true,"runId":self.id,"startTime":self.start,"message":"已连接实时预览"}))
        }
        self.waiting = Some(Instant::now());
        let jpeg = Arc::new(jpeg);
        if self.record_poster {
            self.poster = Some(jpeg.clone());
        }
        let url = host
            .media
            .shared(format!("live-{}", seq % 4), "image/jpeg", jpeg);
        host.emit("studio:mac-preview-frame",json!({"runId":self.id,"sequence":seq,"project":self.project,"scene":self.scene,"url":url}));
    }
    fn input(&mut self, events: &V) -> Res<()> {
        let mut queue = self.control["macInputs"]["events"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        for v in events.as_array().into_iter().flatten() {
            let kind = text(&v["type"]);
            if !matches!(
                kind,
                "move" | "down" | "up" | "scroll" | "keyDown" | "keyUp" | "reset"
            ) {
                continue;
            }
            if kind == "move" && queue.last().is_some_and(|p| p["type"] == "move") {
                queue.pop();
            }
            if queue.len() >= 128 {
                self.input += 1;
                queue = vec![json!({"type":"reset","sequence":self.input})]
            }
            self.input += 1;
            let mut event = v.clone();
            for key in ["x", "y"] {
                event[key] = json!(num(&v[key]).clamp(0., 1.))
            }
            event["sequence"] = json!(self.input);
            event["delta"] = json!(num(&v["delta"]).clamp(-4., 4.));
            queue.push(event);
        }
        self.control(json!({"macInputs":{"session":self.id,"events":queue}}))
    }
}
pub fn quality_flag(q: &str) -> &'static str {
    match q {
        "low" => "-l",
        "high" => "--hd",
        "ultra" => "--uhd",
        _ => "-m",
    }
}
fn decode(s: &str) -> Res<V> {
    Ok(serde_json::from_slice(&STANDARD.decode(s.trim())?)?)
}
fn matrix(v: &V) -> Res<[f64; 16]> {
    let m: [f64; 16] = serde_json::from_value(v.clone())?;
    let det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8])
        + m[2] * (m[4] * m[9] - m[5] * m[8]);
    if det.abs() <= 1e-8 || m[12].abs() + m[13].abs() + m[14].abs() + (m[15] - 1.).abs() > 1e-6 {
        return Err("变换矩阵不可逆。".into());
    }
    Ok(m)
}
fn apply(delta: &[f64; 16], v: &V) -> Res<V> {
    let m = matrix(v)?;
    let out: [f64; 16] = std::array::from_fn(|i| {
        let n: f64 = (0..4)
            .map(|k| delta[4 * (i / 4) + k] * m[4 * k + i % 4])
            .sum();
        (n * 1e8).round() / 1e8
    });
    Ok(json!(out))
}
impl Studio {
    pub(super) fn tracks(&self, op: &str, value: &V) -> Res<V> {
        let _lock = self.write.lock().unwrap();
        let base = op.ends_with("base-transforms");
        let p = self.project()?.join(if base {
            ".studio/base-transforms.json"
        } else {
            ".studio/object-keyframes.json"
        });
        let mut data = if op.starts_with("save") {
            json!({"version":1,"objects":value["objects"]})
        } else {
            load(&p, json!({"version":1,"objects":{}}))?
        };
        let items = data["objects"].as_object_mut().ok_or("关键帧格式有误。")?;
        if base {
            items.retain(|_, m| matrix(m).is_ok())
        }
        if op.starts_with("get") {
            return Ok(data);
        }
        save(&p, &data)?;
        if !base {
            let _ = self.control(json!({"objectKeyframes":{"id":id(),"objects":data["objects"]}}));
        }
        Ok(json!({"ok":true,"data":data,"message":"已保存"}))
    }
    fn transform(&self, payload: &V) -> Res<()> {
        let target = name(text(&payload["name"]))?;
        let delta = matrix(&payload["delta"])?;
        let _lock = self.write.lock().unwrap();
        let dir = self.project()?.join(".studio");
        let base = dir.join("base-transforms.json");
        let keys = dir.join("object-keyframes.json");
        let mut v = load(&base, json!({"version":1,"objects":{}}))?;
        let before = v["objects"].clone();
        let old = if before[target].is_null() {
            json!([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
        } else {
            before[target].clone()
        };
        v["objects"][target] = apply(&delta, &old)?;
        let mut k = load(&keys, json!({"version":1,"objects":{}}))?;
        if let Some(list) = k["objects"][target].as_array_mut() {
            for frame in list {
                frame["matrix"] = apply(&delta, &frame["matrix"])?
            }
            save(&keys, &k)?;
            let _ = self.control(json!({"objectKeyframes":{"id":id(),"objects":k["objects"]}}));
        }
        save(&base, &v)?;
        self.emit(
            "studio:base-transforms-changed",
            json!({"before":before,"after":v["objects"]}),
        );
        Ok(())
    }
    pub(super) fn control(&self, changes: V) -> Res<()> {
        self.live
            .lock()
            .unwrap()
            .run
            .as_mut()
            .ok_or("请先启动实时预览。")?
            .control(changes)
    }
    fn save_poster(&self, run: &Run) -> Res<()> {
        let Some(ref data) = run.poster else {
            return Ok(());
        };
        let p = self.checked_project(&run.project)?;
        if self.active() != run.project || hash(fs::read(p.join("scene.py"))?) != run.source {
            return Ok(());
        }
        let file = p.join(".studio-preview/last-frame.jpg");
        atomic(&file, data)?;
        let url = self.media.file(&file, "image/jpeg")?;
        self.emit("studio:last-frame", json!(url));
        Ok(())
    }
    pub(super) fn stop_live(&self) {
        let mut l = self.live.lock().unwrap();
        self.jobs.stop("live");
        l.responses.clear();
        l.checkpoint = None;
        if let Some(run) = l.run.take() {
            // Wait for the process, not just the cancellation flag. The child
            // waiter signals us before it takes the Live lock. This also stops
            // two GL workers from overlapping during a rapid project switch.
            if let Err(mpsc::RecvTimeoutError::Timeout) =
                run.exited.recv_timeout(Duration::from_secs(2))
            {
                self.log("预览进程仍在退出。");
            }
            if let Err(e) = self.save_poster(&run) {
                self.log(format!("无法保存上次画面，工程不受影响。{e}"));
            }
            self.emit("studio:scene-status", json!(false));
            self.emit(
                "studio:preview-status",
                json!({"embedded":false,"message":"已停止预览"}),
            );
            self.emit(
                "studio:playback-state",
                json!({"running":false,"paused":false,"completed":false,"exporting":false}),
            );
        }
    }
    pub(super) fn launch_live(
        self: &Arc<Self>,
        options: &V,
        work: Option<(&Path, &Path)>,
    ) -> Res<V> {
        if self.jobs.active("export") {
            return Err("请等待导出完成。".into());
        }
        self.stop_live();
        self.stop_exact();
        self.jobs.stop("proxy");
        let issue = self.storage_issue();
        if !issue.is_empty() {
            return Ok(json!({"ok":false,"code":"LOW_STORAGE","message":issue}));
        }
        let project = self.project()?;
        let source_file = work
            .map(|w| w.0.to_path_buf())
            .unwrap_or_else(|| project.join("scene.py"));
        let source = fs::read_to_string(&source_file)?;
        if ce::source_is_ce(&source) {
            return Ok(
                json!({"ok":false,"code":"COMMUNITY_SCENE","message":"该工程使用 Manim CE，请使用视频预览。"}),
            );
        }
        let scenes = projects::scenes(&source);
        let scene = scenes
            .iter()
            .find(|s| **s == options["sceneName"])
            .or(scenes.first())
            .ok_or("没有找到场景类。")?
            .clone();
        if let Some(problem) = library::blocked(&project, &source, &scene)? {
            return Ok(problem);
        }
        let q = options["quality"].as_str().unwrap_or("medium");
        let start = num(&options["startTime"]).max(0.);
        let paused = truth(&options["startPaused"]);
        let run_id = id();
        let file = project.join(".studio/live-control.json");
        let mut l = self.live.lock().unwrap();
        let mode = if l.mode.is_empty() { "select" } else { &l.mode };
        let (reaped, exited) = mpsc::channel();
        let mut run = Run {
            id: run_id.clone(),
            exited,
            scene: scene.clone(),
            project: self.active(),
            quality: q.into(),
            source: hash(source),
            file: file.clone(),
            control: json!({}),
            at: start,
            start,
            range: V::Null,
            complete: false,
            poster: None,
            record_poster: work.is_none(),
            input: 0,
            frame: 0,
            waiting: None,
            next: None,
        };
        run.control(json!({"paused":paused,"pauseAfter":if paused{start}else{0.},"interactionMode":mode,"interactionShortcuts":l.shortcuts,
            "embedded":true,"macVisible":l.visible.unwrap_or(true),"placement":null}))?;
        let mut cmd = self.command(&project, "manimgl_bootstrap.py", "live")?;
        cmd.arg(source_file)
            .arg(&scene)
            .arg(quality_flag(q))
            .env("MANIM_STUDIO_EDITOR_PID", std::process::id().to_string())
            .env("MANIM_STUDIO_MAC_PREVIEW_SESSION", &run_id)
            .env("MANIM_STUDIO_CONTROL_FILE", &file)
            .env(
                "MANIM_STUDIO_DEPENDENCIES_FILE",
                project.join(".studio/live-control.json.dependencies.json"),
            )
            .env("MANIM_STUDIO_START_TIME", start.to_string());
        if self.light.load(Ordering::Relaxed) {
            cmd.env("MANIM_STUDIO_PREVIEW_FPS", "30");
        }
        if let Some((_, ready)) = work {
            cmd.env("MANIM_STUDIO_WORKBENCH_READY", ready);
        }
        let (mut child, mut sock) = binary(&mut cmd, "MANIM_STUDIO_MAC_PREVIEW_FD")?;
        let token = self.jobs.start("live", true)?;
        self.watch(child.id(), &token);
        let state = run.state();
        l.run = Some(run);
        drop(l);
        self.emit("studio:scene-status", json!(true));
        self.emit("studio:playback-state", state);
        for pipe in [
            Box::new(child.stdout.take().unwrap()) as Box<dyn std::io::Read + Send>,
            Box::new(child.stderr.take().unwrap()),
        ] {
            let host = self.clone();
            let key = run_id.clone();
            stream(pipe, move |line| {
                if let Err(e) = host.protocol(&key, line) {
                    host.log(e.to_string())
                }
            });
        }
        let host = self.clone();
        let flag = token.clone();
        let key = run_id.clone();
        thread::spawn(move || {
            while let Ok(bytes) = packet(&mut sock, &flag, 4 << 20) {
                if !bytes.starts_with(&[255, 216]) {
                    break;
                }
                let mut live = host.live.lock().unwrap();
                let Some(run) = live.run.as_mut().filter(|r| r.id == key) else {
                    break;
                };
                run.frame(&host, bytes);
            }
        });
        let host = self.clone();
        let key = run_id.clone();
        thread::spawn(move || {
            let status = wait(&mut child, &token, 86400);
            let _ = reaped.send(());
            host.jobs.done("live", &token);
            let mut l = host.live.lock().unwrap();
            if l.run.as_ref().is_some_and(|r| r.id == key) {
                if let Some(run) = l.run.take() {
                    let _ = host.save_poster(&run);
                }
                l.responses.clear();
                host.emit("studio:scene-status", json!(false));
                host.emit(
                    "studio:preview-status",
                    json!({"embedded":false,"message":token.failure().unwrap_or("预览已结束"),"interrupted":token.failure().is_some(),"runId":key}),
                );
                host.emit(
                    "studio:playback-state",
                    json!({"running":false,"paused":false,"completed":false,"exporting":false}),
                );
                if !token.stopped() && !status.is_ok_and(|s| s.success()) {
                    host.log("预览进程异常结束，请查看运行日志。")
                }
            }
        });
        Ok(
            json!({"ok":true,"runId":run_id,"sceneName":scene,"paused":paused,"message":"正在启动实时预览…"}),
        )
    }
    fn protocol(&self, key: &str, line: &str) -> Res<()> {
        let mut l = self.live.lock().unwrap();
        let Some(r) = l.run.as_mut().filter(|r| r.id == key) else {
            return Ok(());
        };
        let Some((_, body)) = line.split_once("MANIM_STUDIO_") else {
            if !line.contains("pkg_resources") {
                self.log(line)
            }
            return Ok(());
        };
        let (event, s) = body.trim().split_once(':').unwrap_or((body, ""));
        match event {
            "MAC_INPUT_ACK" => {
                let ack = s.parse::<u64>()?;
                if let Some(queue) = r.control["macInputs"]["events"].as_array_mut() {
                    queue.retain(|v| v["sequence"].as_u64().unwrap_or(0) > ack)
                }
            }
            "SEEK_RANGE" => r.range = serde_json::from_str(s)?,
            "TIME" | "PLAYBACK_COMPLETE" => {
                if let Ok(t) = s.parse::<f64>() {
                    if t < r.at - 0.04 {
                        r.complete = false
                    }
                    r.at = t;
                    self.emit("studio:live-time", r.time())
                }
                if event == "PLAYBACK_COMPLETE" {
                    r.complete = true;
                    r.control(json!({"paused":true,"pauseAfter":r.at}))?;
                    self.emit("studio:playback-state", r.state());
                }
            }
            "ORIENTATION" => {
                let matrix = s
                    .split(',')
                    .map(str::parse::<f64>)
                    .collect::<Result<Vec<_>, _>>()?;
                if matrix.len() == 9 {
                    self.emit("studio:camera-orientation", json!(matrix))
                }
            }
            "CAMERA" | "OBJECT_TRANSFORM" => {
                let (id, result) = s.split_once(':').ok_or("无效的变换数据。")?;
                if let Some(tx) = l.responses.remove(id) {
                    let data = if event == "CAMERA" {
                        json!({"ok":true,"pose":result,"message":"已记录摄影机关键帧"})
                    } else if result == "ERROR" {
                        json!({"ok":false,"message":"请先在画面中选中对象。"})
                    } else {
                        let mut d = decode(result)?;
                        d["ok"] = json!(true);
                        d
                    };
                    let _ = tx.send(data);
                }
            }
            "BASE_TRANSFORM" => {
                drop(l);
                self.transform(&decode(s)?)?
            }
            "ANNOTATION_REQUEST" => self.emit("studio:popup-add", decode(s)?),
            "GEOMETRY_EDIT" => self.emit("studio:geometry-edit", decode(s)?),
            "GEOMETRY_CONTEXT" | "SELECTION_CANDIDATES" => self.emit("studio:context", decode(s)?),
            "CHARACTER_TARGET" => {
                r.control(json!({"characterTarget":null}))?;
                self.emit("studio:character-target", decode(s)?)
            }
            "PLACEMENT_COMMIT" => {
                let mut p = decode(s)?;
                if p["kind"].is_null() {
                    p["kind"] = r.control["placement"]["kind"].clone()
                }
                self.emit("studio:add-object-request", p)
            }
            "TRANSFORM_HISTORY" => {
                self.emit("studio:transform-history", json!(s.parse::<usize>()?))
            }
            "COMMAND" => {
                drop(l);
                let (key, option) = s.split_once(':').unwrap_or((s, ""));
                match key {
                    "PLAY_PAUSE" => {
                        self.live_command("toggle-pause", &V::Null)?;
                    }
                    "INSERT_KEYFRAME" => self.emit("studio:insert-keyframe", V::Null),
                    "UNDO" => self.emit("studio:undo-command", V::Null),
                    "REDO" => self.emit("studio:redo-command", V::Null),
                    "CAMERA_VIEW" => {
                        self.live_command("set-camera-view", &json!([option]))?;
                    }
                    "PLACEMENT_CANCEL" | "INTERACTION_MODE" => {
                        self.live_command(
                            "set-interaction-mode",
                            &json!([if option.is_empty() { "select" } else { option }]),
                        )?;
                    }
                    _ => (),
                }
            }
            _ => self.log(line),
        }
        Ok(())
    }
    pub(super) fn seek_live(self: &Arc<Self>, a: &V) -> Res<V> {
        let target = num(&a[0]).max(0.);
        let opts = &a[1];
        let only = truth(&opts["reuseOnly"]);
        let mut l = self.live.lock().unwrap();
        if let Some(r) = l.run.as_mut() {
            let paused = opts["startPaused"]
                .as_bool()
                .unwrap_or(truth(&r.control["paused"]));
            let range =
                r.range.is_array() && target >= num(&r.range[0]) && target < num(&r.range[1]);
            let same = opts["quality"].as_str().is_none_or(|q| q == r.quality)
                && opts["sceneName"].as_str().is_none_or(|s| s == r.scene)
                && hash(fs::read(self.project()?.join("scene.py"))?) == r.source;
            if same && (!only || range) {
                let reload = !(range || target >= r.at && !r.complete);
                r.complete = false;
                let req = json!({"id":id(),"time":target});
                if reload {
                    r.range = V::Null;
                    r.start = target;
                    r.control(json!({"paused":paused,"pauseAfter":target,"warmSeek":null,"reloadScene":req}))?
                } else {
                    r.control(json!({"paused":paused,"pauseAfter":target,"warmSeek":req}))?
                }
                self.emit("studio:playback-state", r.state());
                return Ok(
                    json!({"ok":true,"reused":true,"reloaded":reload,"paused":paused,"runId":r.id}),
                );
            }
        }
        drop(l);
        if only {
            return Ok(json!({"ok":true,"reused":false}));
        }
        let mut opts = opts.clone();
        opts["startTime"] = json!(target);
        self.launch_live(&opts, None)
    }
    pub(super) fn live_command(&self, op: &str, a: &V) -> Res<V> {
        let mut l = self.live.lock().unwrap();
        let request = id();
        let x = &a[0];
        let ok = json!({"ok":true});
        match op {
            "mac-input" => {
                if let Some(r) = l.run.as_mut() {
                    r.input(x)?
                }
                return Ok(ok);
            }
            "mac-ack" => {
                if let Some(r) = l.run.as_mut().filter(|r| r.id == a[0] && r.frame == a[1]) {
                    r.waiting = None;
                    if let Some(jpeg) = r.next.take() {
                        r.frame(self, jpeg)
                    }
                }
                return Ok(ok);
            }
            "set-preview-visible" => {
                l.visible = x.as_bool();
                if let Some(r) = l.run.as_mut() {
                    r.control(json!({"macVisible":x}))?
                }
                return Ok(ok);
            }
            "set-interaction-mode" | "place-object" => {
                let mode = if op == "place-object" {
                    "annotate"
                } else {
                    text(x)
                };
                if op == "place-object" && l.run.is_none() {
                    return Err("实时预览未运行。".into());
                }
                l.mode = mode.into();
                if let Some(r) = l.run.as_mut() {
                    let placement = if op == "place-object" {
                        json!({"id":id(),"kind":x})
                    } else {
                        V::Null
                    };
                    let mut patch = json!({"interactionMode":mode,"interactionModeRequest":request,"placement":placement});
                    if mode == "select" {
                        patch["paused"] = json!(true);
                        patch["pauseAfter"] = json!(r.at)
                    }
                    r.control(patch)?;
                    self.emit("studio:playback-state", r.state());
                }
                self.emit("studio:interaction-mode", json!(mode));
                return Ok(ok);
            }
            "set-interaction-shortcuts" => {
                l.shortcuts = x.clone();
                if let Some(r) = l.run.as_mut() {
                    r.control(json!({"interactionShortcuts":x}))?
                }
                return Ok(ok);
            }
            "capture-camera" | "capture-object-transform" => {
                if l.run.is_none() {
                    return Err("请先启动实时预览。".into());
                }
                let (tx, rx) = mpsc::sync_channel(1);
                l.responses.insert(request.clone(), tx);
                l.run.as_mut().unwrap().control(if op == "capture-camera" {
                    json!({"cameraRequest":request})
                } else {
                    json!({"objectTransformRequest":{"id":request,"target":x}})
                })?;
                drop(l);
                let result = rx.recv_timeout(Duration::from_secs(4));
                self.live.lock().unwrap().responses.remove(&request);
                return result.map_err(|_| "读取预览状态超时。".into());
            }
            _ => (),
        }
        let run = l.run.as_mut().ok_or("请先启动实时预览。")?;
        let change = match op {
            "set-paused" | "toggle-pause" => {
                let paused = if op == "set-paused" {
                    truth(x)
                } else {
                    !truth(&run.control["paused"])
                };
                if !paused && run.complete {
                    self.emit("studio:replay-request", V::Null);
                    return Ok(ok);
                }
                run.control(json!({"paused":paused,"pauseAfter":if paused{run.at}else{0.}}))?;
                self.emit("studio:playback-state", run.state());
                if !paused {
                    drop(l);
                    self.stop_exact();
                    self.jobs.stop("proxy")
                }
                return Ok(
                    json!({"ok":true,"paused":paused,"message":if paused{"已暂停"}else{"已继续"}}),
                );
            }
            "set-camera-view" => {
                let mut camera = json!({"id":request,"duration":0.2});
                camera["pose"] = match text(x) {
                    "front" => json!([0, 90, 0]),
                    "back" => json!([180, 90, 0]),
                    "top" => json!([0, 0, 0]),
                    "bottom" => json!([0, 180, 0]),
                    "left" => json!([90, 90, 0]),
                    "right" => json!([-90, 90, 0]),
                    "center" => {
                        camera["center"] = json!(true);
                        V::Null
                    }
                    _ => return Err("未知机位。".into()),
                };
                run.control(json!({"cameraView":camera,"paused":true,"pauseAfter":0}))?;
                self.emit("studio:playback-state", run.state());
                return Ok(ok);
            }
            "focus-object" => {
                run.control(json!({"selectionChoice":{"id":request,"name":x,"time":a[1],"additive":truth(&a[3]),"onlyVisible":truth(&a[2])}}))?;
                if !truth(&a[2]) {
                    return Ok(ok);
                }
                let path = run.file.with_extension("json.selection.json");
                drop(l);
                for _ in 0..35 {
                    if let Ok(reply) = load(&path, V::Null) {
                        if reply["id"] == request {
                            return Ok(json!({"ok":true,"visible":reply["visible"]}));
                        }
                    }
                    thread::sleep(Duration::from_millis(25))
                }
                return Err("尚未返回可见性状态。".into());
            }
            "set-point-label"
            | "set-object-visibility"
            | "begin-character-target"
            | "preview-object-position" => {
                let field = match op {
                    "set-point-label" => "pointLabel",
                    "set-object-visibility" => "objectVisibility",
                    "preview-object-position" => "inspectorPosition",
                    _ => "characterTarget",
                };
                let mut data = x.clone();
                data["id"] = json!(request);
                if op == "set-point-label" {
                    if text(&x["text"]).trim().is_empty() {
                        return Err("标签不能为空。".into());
                    }
                    self.emit("studio:geometry-edit",json!({"kind":"point-label","name":x["name"],"label":x["text"],"visible":x["visible"]}))
                }
                json!({(field):data})
            }
            "start-modal-transform" => json!({"modalTransform":{"id":request,"mode":x}}),
            "reset-selected-position" => json!({"resetSelectedPositionRequest":request}),
            "undo-live-transform" => json!({"transformUndoRequest":request}),
            "redo-live-transform" => json!({"transformRedoRequest":request}),
            _ => return Err(format!("无法识别的预览操作 {op}").into()),
        };
        run.control(change)?;
        Ok(ok)
    }
    pub(super) fn workbench(self: &Arc<Self>, data: &V) -> Res<V> {
        let _lock = self.transport.lock().unwrap();
        let p = self.project()?;
        let dir = p.join(".studio-workbench");
        fs::create_dir_all(&dir)?;
        let mut payload = data.clone();
        let mut reused = false;
        let wait = |path: &Path, secs: u64| -> Res<V> {
            let start = Instant::now();
            while start.elapsed().as_secs() < secs && self.jobs.active("live") {
                if let Ok(r) = load(path, V::Null) {
                    if r.is_object() {
                        let _ = fs::remove_file(path);
                        return Ok(r);
                    }
                }
                thread::sleep(Duration::from_millis(30))
            }
            self.stop_live();
            Err("片段执行超时或已停止。".into())
        };
        if data["action"] == "block" {
            let plan = self.helper("interactive_workbench.py", data)?;
            if !truth(&plan["ok"]) {
                return Ok(plan);
            }
            let key = exact::fingerprint(&p, &json!([plan["key"], data["quality"]]))?;
            {
                let l = self.live.lock().unwrap();
                if let Some(run) = &l.run {
                    reused = truth(&plan["reusable"])
                        && l.checkpoint.as_ref() == Some(&(key.clone(), run.id.clone()))
                }
            }
            if !reused {
                let file = dir.join("local-scene.py");
                let ready = dir.join(format!("{}-ready.json", id()));
                atomic(&file, text(&plan["source"]).as_bytes())?;
                let started = self.launch_live(
                    &json!({"sceneName":data["scene"],"quality":data["quality"]}),
                    Some((&file, &ready)),
                )?;
                if started["ok"] != true {
                    return Ok(started);
                }
                let init = wait(&ready, 45)?;
                if init["ok"] != true {
                    self.stop_live();
                    return Ok(init);
                }
                self.live.lock().unwrap().checkpoint = Some((key, text(&started["runId"]).into()));
            }
            payload = json!({"action":"block","block":plan["block"],"reused":reused});
        }
        let path = dir.join(format!("{}.json", id()));
        payload["response"] = json!(path);
        payload["id"] = json!(id());
        self.control(json!({"workbenchRequest":payload}))?;
        let mut result = wait(&path, 60)?;
        result["reused"] = json!(reused);
        if data["action"] == "block" {
            self.live_command("set-paused", &json!([true]))?;
        }
        Ok(result)
    }
}
