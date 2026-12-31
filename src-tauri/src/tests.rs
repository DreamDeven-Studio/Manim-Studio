use super::*;
use std::{
    sync::mpsc::{self, Receiver},
    time::{Duration, Instant},
};
type Fixture = (tempfile::TempDir, Arc<Studio>, Receiver<(String, V)>);
fn fixture() -> Fixture {
    let tmp = tempfile::tempdir().unwrap();
    let (tx, rx) = mpsc::channel();
    let s = Studio::new(
        tmp.path().into(),
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("runtime"),
        Arc::new(move |k, v| {
            let _ = tx.send((k.into(), v));
        }),
    )
    .unwrap();
    (tmp, s, rx)
}
#[test]
fn lifecycle() -> Res<()> {
    let (tmp, s, _) = fixture();
    let call = |cmd: &str, args: V| s.library(cmd, &args);
    assert_eq!(s.list()?["projects"].as_array().unwrap().len(), 8);
    assert!(call("create-project", json!(["../escape"])).is_err());
    let created = call("create-project", json!(["新建", "camera"]))?;
    assert_eq!(created["name"], "新建");
    let snapshot = call("select-project", json!(["新建"]))?;
    assert_eq!(snapshot["defaultScene"], "MainScene");
    let old = snapshot["content"].clone();
    call("save-scene", json!(["class Piece(Scene): pass"]))?;
    assert_eq!(call("undo-scene", json!([]))?["content"], old);
    call("set-project-folder", json!(["新建", "未归档"]))?;
    call("rename-project-folder", json!(["未归档", "资料"]))?;
    let trash = call("trash-project-folder", json!(["资料"]))?;
    assert!(!s.root.join("新建").exists());
    call("create-project", json!(["新建", "blank"]))?;
    assert!(call("restore-project", json!([trash["id"]])).is_err());
    call("rename-project", json!(["新建", "另一个"]))?;
    call("restore-project", json!([trash["id"]]))?;
    assert_eq!(call("select-project", json!(["新建"]))?["content"], old);
    let copy = s.import_project(&s.project()?, "新建")?;
    assert_eq!(copy, "新建 2");
    call("trash-project", json!(["Welcome"]))?;
    let again = Studio::new(tmp.path().into(), s.runtime.clone(), Arc::new(|_, _| {}))?;
    assert!(!again.root.join("Welcome").exists());
    Ok(())
}
#[test]
#[ignore = "Requires installed ManimGL and Apple OpenGL"]
fn exact_camera() -> Res<()> {
    let (_tmp, s, rx) = fixture();
    let src = s.library("select-project", &json!(["积木运镜"]))?["content"].clone();
    let mut times = vec![];
    let mut first = String::new();
    for i in 0..12 {
        let start = Instant::now();
        let result = s.seek(&json!(["MainScene", i as f64 / 10., src, "exact"]))?;
        assert_eq!(result["ok"], true, "{result}");
        loop {
            let (k, v) = rx.recv_timeout(Duration::from_secs(100))?;
            if k == "studio:log" {
                eprintln!("{v}");
                continue;
            }
            if k != "studio:exact-frame" || v["status"] == "rendering" {
                continue;
            }
            assert_eq!(v["status"], "ready", "{v}");
            let url = text(&v["url"]);
            if i == 0 {
                first = url.into()
            }
            let response = s.media.serve(tauri::http::Request::get(url).body(vec![])?);
            times.push(start.elapsed().as_secs_f64() * 1000.);
            assert_eq!(response.status(), 200);
            assert!(response.body().starts_with(b"\x89PNG"));
            if let Some(p) = std::env::var_os("STUDIO_TEST_FRAMES") {
                fs::write(
                    PathBuf::from(p).join(format!("frame-{i}.png")),
                    response.body(),
                )?
            }
            break;
        }
    }
    let again = s.seek(&json!(["MainScene", 0, src, "exact"]))?;
    assert_eq!(again["url"], first);
    assert_eq!(again["cached"], true);
    s.stop_exact();
    eprintln!("camera ms: {times:?}");
    times[1..].sort_by(f64::total_cmp);
    eprintln!("median warm {}", times[6]);
    Ok(())
}
#[test]
#[ignore = "Uses the hidden Apple OpenGL surface"]
fn live_camera() -> Res<()> {
    let (_tmp, s, rx) = fixture();
    s.library("select-project", &json!(["积木运镜"]))?;
    let start = Instant::now();
    let started = s.launch_live(
        &json!({"sceneName":"MainScene","quality":"low","startPaused":true}),
        None,
    )?;
    assert_eq!(started["ok"], true, "{started}");
    let test = (|| -> Res<()> {
        loop {
            let (k, v) = rx.recv_timeout(Duration::from_secs(70))?;
            if k == "studio:log" {
                eprintln!("{v}")
            }
            if k == "studio:scene-status" && v == false {
                return Err("预览提前结束。".into());
            }
            if k == "studio:mac-preview-frame" {
                s.live_command("mac-ack", &json!([v["runId"], v["sequence"]]))?;
                break;
            }
        }
        eprintln!("first JPEG {:?}", start.elapsed());
        let before = s.live_command("capture-camera", &json!([]))?;
        s.live_command("set-camera-view", &json!(["left"]))?;
        // A request arriving in the same control packet must get the end of
        // the transition, not the interpolated angle at the time of the click.
        let after = s.live_command("capture-camera", &json!([]))?;
        eprintln!("camera {before} {after}");
        assert_ne!(before["pose"], after["pose"]);
        assert!(
            text(&after["pose"]).starts_with("reorient(90, 90, 0"),
            "{after}"
        );
        s.live_command("set-paused", &json!([false]))?;
        std::thread::sleep(Duration::from_millis(500));
        s.live_command("set-paused", &json!([true]))?;
        assert!(rx
            .try_iter()
            .any(|(k, d)| k == "studio:live-time" && num(&d["time"]) > 0.1));
        Ok(())
    })();
    let live_pids = s.workers.lock().unwrap().root_processes();
    s.stop_live();
    test?;
    assert_eq!(live_pids.len(), 1);
    #[cfg(unix)]
    {
        let probe = std::process::Command::new("/bin/ps")
            .args(["-p", &live_pids[0].to_string(), "-o", "pid="])
            .output()?;
        assert!(
            probe.stdout.is_empty(),
            "the stopped renderer is still alive"
        );
    }
    #[cfg(windows)]
    assert!(crate::windows::sample(live_pids.into_iter())
        .unwrap()
        .is_empty());
    let url = s.dispatch("get-last-frame", &json!([]))?;
    let image = s
        .media
        .serve(tauri::http::Request::get(text(&url)).body(vec![])?);
    assert_eq!(image.status(), 200);
    assert!(image.body().starts_with(&[255, 216]));
    Ok(())
}
#[test]
#[ignore = "Requires ManimGL and FFmpeg"]
fn formats() -> Res<()> {
    let (_tmp, s, rx) = fixture();
    s.library("create-project", &json!(["短片", "blank"]))?;
    s.library("select-project", &json!(["短片"]))?;
    let source="from manimlib import *\nclass MainScene(InteractiveScene):\n    def construct(self):\n        self.play(ShowCreation(Circle(color=BLUE)),run_time=0.5)\n";
    s.library("save-scene", &json!([source]))?;
    let r = json!({"project":"短片","scene":"MainScene"});
    let clip = s.audio("audio-add", &json!([r, "impact", 0.05]))?;
    s.audio("audio-save", &json!([r, [clip]]))?;
    let mut errors = vec![];
    for format in ["mp4", "mov", "webm", "png-sequence", "gif"] {
        if format == "png-sequence" {
            s.audio("audio-save", &json!([r, []]))?;
        }
        let opts = json!({"sceneName":"MainScene","exportVideo":true,"quality":"low","timelineDuration":0.5,"exportOptions":{"format":format,"fps":24,"width":320,"height":180,"transparent":true}});
        s.export(&opts)?;
        loop {
            let (k, v) = rx.recv_timeout(Duration::from_secs(80))?;
            if k == "studio:log" && (!text(&v).contains("it/s")) {
                eprintln!("{v}")
            }
            if k == "studio:export-progress" && v["active"] == false {
                if v["status"] != "completed" {
                    errors.push(v);
                    break;
                }
                let file = PathBuf::from(text(&v["file"]));
                let sample = if format == "png-sequence" {
                    assert_eq!(fs::read_dir(&file)?.count(), 12);
                    file.join("frame-000001.png")
                } else {
                    file.clone()
                };
                let info = audio::probe(&sample, &Default::default())?;
                eprintln!("{} {}", format, info);
                assert_eq!(info["streams"][0]["width"], 320);
                assert_eq!(info["streams"][0]["height"], 180);
                let stream = &info["streams"][0];
                if format == "mov" {
                    assert!(text(&stream["pix_fmt"]).contains("yuva"))
                }
                if matches!(format, "mp4" | "webm" | "mov") {
                    assert_eq!(stream["r_frame_rate"], "24/1")
                }
                if format == "gif" {
                    assert_eq!(stream["nb_frames"], "12");
                }
                if matches!(format, "mp4" | "mov" | "webm") {
                    assert_eq!(info["streams"][1]["codec_type"], "audio")
                }
                break;
            }
        }
    }
    assert!(errors.is_empty(), "{errors:?}");
    Ok(())
}

fn blank(s: &Arc<Studio>) -> Res<String> {
    s.library("create-project", &json!(["验收", "blank"]))?;
    Ok(text(&s.library("select-project", &json!(["验收"]))?["content"]).to_owned())
}

#[test]
#[ignore = "Requires Python 3.11 for the syntax-only timing editor"]
fn community_group_timing() -> Res<()> {
    let (_tmp, s, _) = fixture();
    blank(&s)?;
    let source = "from manim import *\nclass MainScene(Scene):\n    def construct(self):\n        self.wait(.5)\n        self.play(Create(小圆), FadeIn(圆心), run_time=1)  # 同步\n";
    let plan = |src: &str, mode: &str, line: u64, seconds: f64| {
        s.dispatch("workbench-plan",&json!([{"source":src,"scene":"MainScene","action":"community-timing","line":line,"mode":mode,"seconds":seconds}]))
    };
    let edited = plan(source, "resize", 5, 1.35)?;
    assert_eq!(
        edited["source"],
        source.replace("run_time=1", "run_time=1.35")
    );
    let moved = plan(source, "move", 5, 0.4)?;
    let delayed = source.replace(
        "        self.play",
        "        self.wait(0.40)  # studio-delay:clip-0\n        self.play",
    );
    assert_eq!(moved["source"], delayed);
    assert_eq!(plan(&delayed, "move", 6, -0.75)?["source"], source);
    let trimmed = plan(&delayed, "trim-start", 6, 0.25)?;
    assert_eq!(
        trimmed["source"],
        delayed
            .replace("0.40", "0.65")
            .replace("run_time=1", "run_time=0.75")
    );
    let multiline = source.replace(", run_time=1)", ",  # 保留\n        )");
    assert_eq!(
        plan(&multiline, "resize", 5, 0.7)?["source"],
        multiline.replace("圆心),", "圆心), run_time=0.70,")
    );
    for (variant, line) in [
        (source.replace("run_time=1", "run_time=时长"), 5),
        (
            source.replace("self.play", "for n in range(4):\n            self.play"),
            6,
        ),
        (source.replace("self.play", "x = 1; self.play"), 5),
    ] {
        assert_eq!(plan(&variant, "resize", line, 2.0)?["ok"], false);
    }
    assert!(!text(&s.library("read-scene", &json!([]))?).contains("小圆"));
    Ok(())
}

#[test]
fn community_source_rejects_gl_insertions() -> Res<()> {
    let (tmp, s, _) = fixture();
    blank(&s)?;
    let source = "from manim import *\nclass MainScene(Scene):\n    def construct(self):\n        self.wait(1)\n";
    s.dispatch("save-scene", &json!([source]))?;
    assert!(s
        .ggb(&tmp.path().join("unread.ggb"), "MainScene")
        .unwrap_err()
        .to_string()
        .contains("ManimGL"));
    let data = json!({"projectName":"验收","fps":24,"source":source});
    assert!(s
        .blender(tmp.path(), &data)
        .unwrap_err()
        .to_string()
        .contains("ManimGL"));
    assert_eq!(s.dispatch("read-scene", &json!([]))?, source);
    Ok(())
}

#[test]
#[ignore = "Requires installed Manim Community, macOS say and FFmpeg"]
fn ce_film() -> Res<()> {
    let (_tmp, s, _) = fixture();
    blank(&s)?;
    let source="from manim import *\nclass MainScene(Scene):\n    def construct(self):\n        dot=Dot()\n        self.add(dot)\n        self.play(dot.animate.scale(3),run_time=.4)\n";
    s.dispatch("save-scene", &json!([source]))?;
    let opts = json!({"narration":"圆的半径变大了。面积也会变大吗？","sceneClass":"MainScene","quality":"ql","name":"圆"});
    s.dispatch("ce-film-save-settings", &json!([opts]))?;
    assert_eq!(
        s.dispatch("ce-film-load-settings", &json!([]))?["narration"],
        opts["narration"]
    );
    let film = s.dispatch("ce-film-run", &json!([opts]))?;
    eprintln!("CE: {film}");
    assert_eq!(film["ok"], true);
    assert_eq!(film["film"]["freezeTailApplied"], true);
    assert!((num(&film["film"]["duration"]) - num(&film["voice"]["duration"])).abs() < 0.1);
    let info = audio::probe(Path::new(text(&film["film"]["video"])), &Default::default())?;
    assert_eq!(info["streams"][0]["height"], 480);
    assert_eq!(info["streams"][1]["codec_name"], "aac");
    let subs = fs::read_to_string(text(&film["film"]["srt"]))?;
    assert!(subs.contains("圆的半径变大了\n") && subs.contains("面积也会变大吗？"));
    assert_eq!(subs.matches(" --> ").count(), 2);
    assert_eq!(s.library("read-scene", &json!([]))?, source);
    assert_eq!(
        s.dispatch("list-exports", &json!([]))?[0]["file"],
        film["film"]["video"]
    );
    if let Some(target) = std::env::var_os("STUDIO_TEST_CE") {
        let dir = PathBuf::from(target);
        fs::create_dir_all(&dir)?;
        for (k, f) in [("srt", "film.srt"), ("video", "film.mp4")] {
            fs::copy(text(&film["film"][k]), dir.join(f))?;
        }
    }
    Ok(())
}

#[test]
#[ignore = "Requires ManimGL and the bundled Python helpers"]
fn ggb_and_blender() -> Res<()> {
    let (tmp, s, _) = fixture();
    let code = blank(&s)?;
    let project = s.project()?;
    let dir = tmp.path().join("frames");
    fs::create_dir_all(&dir)?;
    let input = json!({"projectName":"验收","scene":"MainScene","source":code,"fps":24});
    assert!(s.blender(&dir, &input).is_err() || s.blender(&dir, &input)?["ok"] == false);
    assert_eq!(fs::read_to_string(project.join("scene.py"))?, code);
    for i in 1..=3 {
        fs::copy(
            s.runtime.join("starters/camera.png"),
            dir.join(format!("{i:04}.png")),
        )?;
    }
    let result = s.blender(&dir, &input)?;
    assert_eq!(result["ok"], true, "{result}");
    assert_eq!(result["frameCount"], 3);
    assert_eq!(s.library("undo-scene", &json!([]))?["content"], code);
    let xml = r#"<geogebra format="5.0"><construction><element type="point" label="A"><show object="true" label="false"/><coords x="1" y="2" z="1"/></element></construction></geogebra>"#;
    let ggb = dir.join("点.ggb");
    let mut cmd = std::process::Command::new(s.python().unwrap());
    cmd.arg("-c").arg("import sys,zipfile;z=zipfile.ZipFile(sys.argv[1],'w');z.writestr('geogebra.xml',sys.stdin.buffer.read());z.close()").arg(&ggb);
    worker::capture(&mut cmd, xml.as_bytes().to_vec(), &Default::default(), 10)?;
    let result = s.ggb(&ggb, "MainScene")?;
    assert_eq!(result["ok"], true, "{result}");
    let content = text(&result["content"]);
    assert!(content.contains("studio-ggb-import:start"));
    let preview = project
        .join(".studio/ggb")
        .join(text(&result["importId"]))
        .join("converted-preview.png");
    assert!(preview.metadata()?.len() > 200);
    assert_eq!(s.library("undo-scene", &json!([]))?["content"], code);
    Ok(())
}

#[test]
fn language_fonts_tracks() -> Res<()> {
    let (_tmp, s, _) = fixture();
    blank(&s)?;
    for (pref, expected) in [
        ("zh-TW", "zh-Hant"),
        ("zh-SG", "zh-Hans"),
        ("en-GB", "en"),
        ("ja-JP", "ja"),
        ("ko-KR", "ko"),
    ] {
        assert_eq!(s.language(&V::Null, &json!([pref]))?["language"], expected);
    }
    let saved = s.dispatch(
        "save-provider",
        &json!([{"provider":"codex","uiFont":"smiley","videoFont":"smiley","language":"en"}]),
    )?;
    assert_eq!(saved["language"], "en");
    assert_eq!(saved["videoFont"], "smiley");
    assert!(text(&saved["uiFontCss"]).contains("studio-preview://"));
    let matrix = json!([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    let tracks = json!({"version":1,"objects":{"point":[{"time":0.5,"matrix":matrix}]}});
    s.tracks("save-object-keyframes", &tracks)?;
    assert_eq!(s.tracks("get-object-keyframes", &V::Null)?, tracks);
    let bases = json!({"version":1,"objects":{"point":matrix}});
    s.tracks("save-base-transforms", &bases)?;
    assert_eq!(s.tracks("get-base-transforms", &V::Null)?, bases);
    Ok(())
}
#[test]
fn complete_commands() -> Res<()> {
    let actions: V = serde_json::from_str(include_str!("../../src/commands.json"))?;
    let implementation = [
        include_str!("dispatch.rs"),
        include_str!("main.rs"),
        include_str!("../../src/native.ts"),
    ]
    .join("\n");
    let a = actions["actions"].as_object().unwrap();
    eprintln!("{} user actions", a.len());
    for key in a.values() {
        let op = text(key);
        let local = matches!(
            op,
            "quality-menu"
                | "show-tool-menu"
                | "schedule-tool-menu-hide"
                | "open-add-menu"
                | "open-floating-menu"
                | "close-floating-menu"
        );
        assert!(
            local || implementation.contains(&format!("\"{op}\"")),
            "{op}"
        );
    }
    Ok(())
}

#[test]
#[ignore = "Uses a local test endpoint and the installed Python AST helpers"]
fn assistant_review() -> Res<()> {
    use std::{
        io::{BufRead, BufReader, Read},
        net::TcpListener,
        thread,
    };
    let (tmp, s, _) = fixture();
    let _ = blank(&s)?;
    let base="from manimlib import *\nclass MainScene(InteractiveScene):\n    def construct(self):\n        dot = Dot(color=BLUE)\n        self.add(dot)\n";
    s.library("save-scene", &json!([base]))?;
    let new = base.replace("BLUE", "RED");
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let base_url = format!("http://{}/v1", listener.local_addr()?);
    let response =
        json!({"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":new}}]})
            .to_string();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        for socket in listener.incoming().take(6) {
            let mut socket = socket.unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut size = 0;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line.trim().is_empty() {
                    break;
                }
                if let Some(v) = line.to_lowercase().strip_prefix("content-length: ") {
                    size = v.trim().parse::<usize>().unwrap()
                }
                assert!(!line.to_lowercase().starts_with("authorization:"));
            }
            let mut bytes = vec![0; size];
            reader.read_exact(&mut bytes).unwrap();
            let request: V = serde_json::from_slice(&bytes).unwrap();
            let prompt = text(&request["messages"][0]["content"]);
            if prompt.contains("cancel-test") {
                tx.send(()).unwrap();
                thread::sleep(Duration::from_secs(4));
                break;
            }
            write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",response.len(),response).unwrap();
        }
    });
    let config = s.dispatch(
        "save-provider",
        &json!([{"provider":"openai-compatible","model":"offline","baseUrl":base_url}]),
    )?;
    assert_eq!(config["apiKeyConfigured"], false);
    assert!(!fs::read_to_string(tmp.path().join("settings.json"))?.contains("\"apiKey\""));
    let request = || s.dispatch("request-ai", &json!(["把圆点改成红色"]));
    let first = request()?;
    assert_eq!(first["proposal"]["proposedContent"], new);
    assert_eq!(s.library("read-scene", &json!([]))?, base);
    s.dispatch("reject-ai-proposal", &json!([first["proposal"]["id"]]))?;
    assert!(s
        .dispatch("apply-ai-proposal", &json!([first["proposal"]["id"], new]))
        .is_err());
    let second = request()?;
    let edited = base.replace("BLUE", "GREEN");
    s.library("save-scene", &json!([edited]))?;
    let result = s.dispatch("apply-ai-proposal", &json!([second["proposal"]["id"], new]))?;
    assert_eq!(result["conflict"], true);
    assert_eq!(result["currentContent"], edited);
    s.library("undo-scene", &json!([]))?;
    let third = request()?;
    s.tracks("save-object-keyframes", &json!({"objects":{"dot":[]}}))?;
    let result = s.dispatch("apply-ai-proposal", &json!([third["proposal"]["id"], new]))?;
    assert_eq!(result["conflict"], true);
    let fourth = request()?;
    assert!(s
        .dispatch(
            "apply-ai-proposal",
            &json!([fourth["proposal"]["id"], new.replace("dot", "point")])
        )
        .is_err());
    assert_eq!(
        s.dispatch("apply-ai-proposal", &json!([fourth["proposal"]["id"], new]))?["content"],
        new
    );
    assert_eq!(s.library("undo-scene", &json!([]))?["content"], base);
    let host = s.clone();
    let call = thread::spawn(move || host.dispatch("request-ai", &json!(["cancel-test"])));
    rx.recv_timeout(Duration::from_secs(3))?;
    let when = Instant::now();
    s.dispatch("cancel-ai", &json!([]))?;
    assert!(call
        .join()
        .unwrap()
        .unwrap_err()
        .to_string()
        .contains("取消"));
    assert!(when.elapsed().as_secs_f64() < 1.5);
    Ok(())
}

#[test]
fn copied_exports_and_trash_ids() -> Res<()> {
    let (_tmp, s, _) = fixture();
    blank(&s)?;
    let root = s.project()?;
    let path = root.join(".studio-exports/record/片段.mp4");
    atomic(&path, b"test bytes")?;
    atomic(&root.join(".studio-preview/proxies/proxy.mp4"), b"proxy")?;
    save(
        &root.join(".studio/exports.json"),
        &json!([{"file":path,"status":"completed","id":"sample"}]),
    )?;
    let new = s.import_project(&root, "副本")?;
    let duplicate = s.checked_project(&new)?;
    let resolved = s.exports(&duplicate)?;
    assert_eq!(
        Path::new(text(&resolved[0]["file"])),
        duplicate.join(".studio-exports/record/片段.mp4")
    );
    assert!(!duplicate.join(".studio-preview/proxies/proxy.mp4").exists());
    let long = "画".repeat(78);
    s.library("rename-project", &json!([new, long]))?;
    let moved = s.checked_project(&long)?;
    assert_eq!(
        Path::new(text(&s.exports(&moved)?[0]["file"])),
        moved.join(".studio-exports/record/片段.mp4")
    );
    let id = s.library("trash-project", &json!([long]))?["id"].clone();
    s.library("restore-project", &json!([id]))?;
    assert!(s.checked_project(&long)?.is_dir());
    assert_eq!(fs::read(path)?, b"test bytes");
    Ok(())
}

#[test]
fn job_ownership() -> Res<()> {
    let jobs = worker::Jobs::default();
    let old = jobs.begin("preview", true, Some("one"))?.unwrap();
    assert!(jobs.begin("preview", true, Some("one"))?.is_none());
    let other = jobs.begin("preview", true, Some("two"))?.unwrap();
    assert!(old.stopped());
    assert!(!jobs.done("preview", &old));
    assert!(jobs.active("preview"));
    other.cancel();
    assert!(jobs.done("preview", &other));
    let stopped = jobs.start("preview", true)?;
    jobs.stop("preview");
    assert!(!jobs.done("preview", &stopped));
    assert!(!jobs.active("preview"));
    assert!(ce::source_is_ce("from manim import *"));
    assert!(ce::source_is_ce("import manim as m"));
    assert!(!ce::source_is_ce("from manimlib import *"));
    Ok(())
}

#[test]
#[ignore = "Requires installed ManimGL, Manim Community and FFmpeg"]
fn preview_cache_and_ce_exports() -> Res<()> {
    let (_tmp, s, rx) = fixture();
    blank(&s)?;
    let source="from manimlib import *\nclass MainScene(Scene):\n    def construct(self):\n        self.add(Circle(color=BLUE))\n        self.wait(.5)\n";
    let ce = source.replace("manimlib", "manim");
    let request = json!(["MainScene", "low"]);
    for code in [source, ce.as_str()] {
        assert_eq!(s.dispatch("save-scene", &json!([code]))?["ok"], true);
        assert_eq!(s.dispatch("get-proxy", &request)?, V::Null);
        assert_eq!(s.dispatch("generate-proxy", &request)?["ok"], true);
        assert_eq!(s.dispatch("generate-proxy", &request)?["shared"], true);
        loop {
            let (topic, v) = rx.recv_timeout(Duration::from_secs(145))?;
            if topic == "studio:log" {
                eprintln!("{v}");
                continue;
            }
            if topic != "studio:proxy-status" || v["status"] == "rendering" {
                continue;
            }
            assert_eq!(v["status"], "ready", "{v}");
            assert_eq!(s.dispatch("get-proxy", &request)?, v["url"]);
            let part = s.media.serve(
                tauri::http::Request::get(text(&v["url"]))
                    .header("Range", "bytes=0-31")
                    .body(vec![])?,
            );
            assert_eq!(part.status(), 206);
            assert_eq!(&part.body()[4..8], b"ftyp");
            assert_eq!(
                s.dispatch("get-proxy", &json!(["MainScene", "medium"]))?,
                V::Null
            );
            break;
        }
    }
    assert_eq!(
        s.dispatch("run-scene", &json!([{"sceneName":"MainScene"}]))?["code"],
        "COMMUNITY_SCENE"
    );
    for format in ["mp4", "mov"] {
        let opts = json!([{"sceneName":"MainScene","exportVideo":true,"quality":"low","timelineDuration":0.5,"exportOptions":{"format":format,"fps":24,"width":320,"height":180,"transparent":true}}]);
        s.dispatch("run-scene", &opts)?;
        loop {
            let (topic, v) = rx.recv_timeout(Duration::from_secs(120))?;
            if topic == "studio:log" {
                eprintln!("{v}");
                continue;
            }
            if topic != "studio:export-progress" || v["active"] != false {
                continue;
            }
            assert_eq!(v["status"], "completed", "{v}");
            let info = audio::probe(Path::new(text(&v["file"])), &Default::default())?;
            let stream = &info["streams"][0];
            assert_eq!(stream["width"], 320);
            assert_eq!(stream["height"], 180);
            assert_eq!(stream["r_frame_rate"], "24/1");
            if format == "mov" {
                assert!(text(&stream["pix_fmt"]).contains("yuva"));
            }
            break;
        }
    }
    Ok(())
}

#[test]
fn recover_index_without_touching_source() -> Res<()> {
    let (_tmp, s, _) = fixture();
    let source = blank(&s)?;
    let p = s.project()?;
    let index = p.join(".studio/exports.json");
    let damaged = b"[{}";
    fs::write(&index, damaged)?;
    assert_eq!(s.exports(&p)?, json!([]));
    assert_eq!(fs::read(&index)?, damaged);
    let record = json!({"id":"mock-record","status":"rendering"});
    s.history(&p, &record)?;
    assert_eq!(s.exports(&p)?[0]["status"], "cancelled");
    let backup = fs::read_dir(p.join(".studio"))?
        .filter_map(Result::ok)
        .find(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("exports-recovery-")
        })
        .unwrap();
    assert_eq!(fs::read(backup.path())?, damaged);
    assert_eq!(fs::read_to_string(p.join("scene.py"))?, source);
    Ok(())
}

#[test]
#[ignore = "Requires installed ManimGL and FFmpeg"]
fn cancelling_export_is_atomic() -> Res<()> {
    let (_tmp, s, rx) = fixture();
    blank(&s)?;
    let source="from manimlib import *\nclass MainScene(Scene):\n    def construct(self):\n        self.play(ShowCreation(Circle()),run_time=24)\n";
    s.dispatch("save-scene", &json!([source]))?;
    let options = json!([{"exportVideo":true,"sceneName":"MainScene","timelineDuration":24,"exportOptions":{"width":320,"height":180}}]);
    let owned = s.dispatch("run-scene", &options)?;
    assert!(s.dispatch("run-scene", &options).is_err());
    assert!(s.dispatch("select-project", &json!(["Welcome"])).is_err());
    s.dispatch("stop-scene", &json!([]))?;
    loop {
        let (topic, v) = rx.recv_timeout(Duration::from_secs(20))?;
        if topic == "studio:export-progress" && v["active"] == false {
            assert_eq!(v["id"], owned["id"]);
            assert_eq!(v["status"], "cancelled");
            break;
        }
    }
    let path = s.project()?;
    assert_eq!(s.exports(&path)?[0]["status"], "cancelled");
    assert!(fs::read_dir(path.join(".studio-exports"))?.all(|e| e.unwrap().file_name() == ".work"));
    assert_eq!(fs::read_to_string(path.join("scene.py"))?, source);
    Ok(())
}

#[test]
fn grouped_import_and_rollback() -> Res<()> {
    #[cfg(unix)]
    use std::os::unix::fs::symlink;
    #[cfg(windows)]
    use std::os::windows::fs::symlink_dir as symlink;
    let (_tmp, s, _) = fixture();
    let old = tempfile::tempdir()?;
    let code=b"from manimlib import *\nclass MainScene(Scene):\n    def construct(self):\n        pass\n";
    for label in ["Welcome", "导入一", "导入二"] {
        let p = old.path().join(label);
        atomic(&p.join("scene.py"), code)?;
        atomic(&p.join(".studio/assets/frame.dat"), b"keep")?;
        atomic(&p.join(".studio-exports/.work/part.mp4"), b"drop")?;
        save(
            &p.join(".studio/project.json"),
            &json!({"folder":"序章","archived":true,"pinned":true,"order":2}),
        )?;
    }
    save(
        &old.path().join(".studio-folders.json"),
        &json!({"folders":["序章","空组"],"settings":{"序章":{"pinned":true}}}),
    )?;
    let staged = s.plan_library(old.path())?;
    fs::write(old.path().join("导入二/scene.py"), b"changed")?;
    assert!(s.commit_library(staged).is_err());
    assert!(!s.root.join("Welcome 2").exists() && !s.root.join("导入一").exists());
    fs::write(old.path().join("导入二/scene.py"), code)?;
    let link = old.path().join("导入一/link");
    symlink(old.path().join("Welcome"), &link)?;
    assert!(s.plan_library(old.path()).is_err());
    fs::remove_file(link)?;
    let imported = s.commit_library(s.plan_library(old.path())?)?;
    assert_eq!(imported["imported"], 3);
    assert_eq!(imported["data"]["folderSettings"]["序章"]["pinned"], true);
    let p = s.checked_project("Welcome 2")?;
    let meta = load(&p.join(".studio/project.json"), V::Null)?;
    assert_eq!(meta["order"], 2);
    assert_eq!(meta["archived"], true);
    assert_eq!(meta["pinned"], true);
    assert_eq!(meta["folder"], "序章");
    assert!(!p.join(".studio-exports/.work").exists());
    fs::write(p.join(".studio/assets/frame.dat"), b"edited")?;
    assert_eq!(
        fs::read(old.path().join("Welcome/.studio/assets/frame.dat"))?,
        b"keep"
    );
    let repeated = s.plan_library(old.path())?;
    assert_eq!(repeated.skipped, 3);
    assert!(repeated.copies.is_empty());
    Ok(())
}

#[test]
#[ignore = "Optional local compatibility test, set STUDIO_TEST_LIBRARY to a trusted 1.x directory"]
fn existing_library() -> Res<()> {
    use std::collections::HashMap;
    let Some(old) = std::env::var_os("STUDIO_TEST_LIBRARY").map(PathBuf::from) else {
        return Ok(());
    };
    let (_tmp, s, _) = fixture();
    let mut hashes = HashMap::new();
    for name in projects::dirs(&old)? {
        let path = old.join(&name).join("scene.py");
        if path.is_file() && !path.is_symlink() {
            hashes.insert(name, hash(fs::read(path)?));
        }
    }
    let plan = s.plan_library(&old)?;
    let count = plan.copies.len();
    assert!(!hashes.is_empty());
    assert_eq!(count, hashes.len());
    eprintln!(
        "Migrating {count} non-executing copies into a disposable library. Bytes: {}",
        plan.bytes
    );
    let result = s.commit_library(plan)?;
    assert_eq!(result["imported"], count);
    assert_eq!(s.plan_library(&old)?.skipped, count);
    let mut copies = Vec::new();
    for n in projects::dirs(&s.root)? {
        let folder = s.checked_project(&n)?;
        if folder.join(".studio/import-source.id").exists() {
            copies.push(hash(fs::read(folder.join("scene.py"))?))
        }
    }
    copies.sort();
    let mut expected = hashes.values().cloned().collect::<Vec<_>>();
    expected.sort();
    assert!(expected == copies, "source mismatch");
    for (name, before) in hashes {
        assert!(before == hash(fs::read(old.join(name).join("scene.py"))?));
    }
    Ok(())
}

#[test]
#[ignore = "Requires installed ManimGL and its Python planning helpers"]
fn workbench_unicode() -> Res<()> {
    let (_tmp, s, rx) = fixture();
    blank(&s)?;
    let source = r#"from manimlib import *
class MainScene(InteractiveScene):
    def construct(self):
        半径 = ValueTracker(1.0)  # 滑块
        dot = Dot(color=BLUE)
        self.add(dot)
        self.play(
            dot.animate.shift(RIGHT), run_time=0.25
        )
        self.wait(0.25)
"#;
    s.dispatch("save-scene", &json!([source]))?;
    let plan = |action: &str, arguments: V| -> Res<V> {
        let mut payload = json!({"source":source,"scene":"MainScene","action":action});
        merge(&mut payload, &arguments);
        s.dispatch("workbench-plan", &json!([payload]))
    };
    let change = plan("parameter", json!({"target":"半径","value":2.5}))?;
    assert_eq!(change["source"], source.replace("1.0", "2.5"));
    let incomplete = plan("block", json!({"start":8,"end":9}))?;
    assert_eq!(incomplete["ok"], false);
    let guarded = plan(
        "block",
        json!({"start":7,"end":9,"source":source.replace("self.add(dot)","dot.add_updater(lambda obj: obj.set_x(0))")}),
    )?;
    assert_eq!(guarded["reusable"], false, "{guarded}");
    let block = json!({"action":"block","source":source,"scene":"MainScene","quality":"low","start":7,"end":9});
    let result = (|| -> Res<()> {
        let first = s.dispatch("workbench-execute", &json!([block]))?;
        assert_eq!(first["ok"], true, "{first}");
        assert_eq!(first["reused"], false);
        let frame = rx
            .try_iter()
            .find(|(k, _)| k == "studio:mac-preview-frame")
            .ok_or("片段没有产生预览帧")?
            .1;
        s.live_command("mac-ack", &json!([frame["runId"], frame["sequence"]]))?;
        let second = s.dispatch("workbench-execute", &json!([block]))?;
        assert_eq!(second["ok"], true, "{second}");
        assert_eq!(second["reused"], true, "{second}");
        let parameter = s.dispatch(
            "workbench-execute",
            &json!([{"action":"parameter","target":"半径","value":2.5}]),
        )?;
        assert_eq!(parameter["ok"], true, "{parameter}");
        let bad_target = s.dispatch(
            "workbench-execute",
            &json!([{"action":"parameter","target":"dot","value":3}]),
        )?;
        assert_eq!(bad_target["ok"], false, "{bad_target}");
        assert_eq!(s.dispatch("read-scene", &json!([]))?, source);
        Ok(())
    })();
    s.stop_live();
    if result.is_err() {
        for (k, v) in rx.try_iter() {
            if k == "studio:log" {
                eprintln!("{v}")
            }
        }
    }
    result
}

#[test]
#[ignore = "Requires optional latex, dvisvgm, ManimGL and Apple OpenGL"]
fn formula_frame() -> Res<()> {
    let (_tmp, s, rx) = fixture();
    blank(&s)?;
    let source = r#"from manimlib import *
class MainScene(InteractiveScene):
    def construct(self):
        fraction = Tex(r"\frac{1}{2}+\frac{1}{2}=1", color=BLUE)
        self.add(fraction)
        self.wait(0.25)
"#;
    s.dispatch("save-scene", &json!([source]))?;
    let result = (|| -> Res<()> {
        let r = s.dispatch(
            "seek-exact-frame",
            &json!(["MainScene", 0.1, source, "exact"]),
        )?;
        assert_eq!(r["ok"], true, "{r}");
        loop {
            let (k, m) = rx.recv_timeout(Duration::from_secs(90))?;
            if k == "studio:log" {
                eprintln!("{m}");
                continue;
            }
            if k != "studio:exact-frame" || m["status"] == "rendering" {
                continue;
            }
            assert_eq!(m["status"], "ready", "{m}");
            let image = s
                .media
                .serve(tauri::http::Request::get(text(&m["url"])).body(vec![])?);
            assert_eq!(image.status(), 200);
            assert!(image.body().starts_with(b"\x89PNG") && image.body().len() > 4000);
            if let Some(p) = std::env::var_os("STUDIO_TEST_FORMULA") {
                fs::write(p, image.body())?;
            }
            return Ok(());
        }
    })();
    s.stop_exact();
    result
}

#[test]
#[ignore = "Runs a transient parent and a paused preview transport, requires Pillow"]
fn preview_owner_exit() -> Res<()> {
    let (tmp, s, _) = fixture();
    let script = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/preview_owner.py");
    let mut cmd = s.command(tmp.path(), script.to_str().unwrap(), "owner-check")?;
    let log = worker::capture(&mut cmd, Vec::new(), &Default::default(), 20)?;
    assert_eq!(log.trim(), "ready");
    Ok(())
}

#[test]
#[ignore = "Sequential offscreen check of the eight initial projects and two curve presets"]
fn render_starter_frames() -> Res<()> {
    use std::process::Command;
    let (_tmp, s, rx) = fixture();
    let mut projects = projects::dirs(&s.root)?;
    assert_eq!(projects.len(), 8);
    for name in ["orbit11", "orbit54"] {
        s.library("create-project", &json!([name, name]))?;
        projects.push(name.to_owned());
    }
    s.quality("low");
    for name in projects {
        let data = s.dispatch("select-project", &json!([name]))?;
        let source = text(&data["content"]);
        assert!(source.contains("class MainScene("));
        let frame = s.seek(&json!(["MainScene", 1.25, source, "exact"]))?;
        assert_eq!(frame["ok"], true, "{name} {frame}");
        loop {
            let (key, v) = rx.recv_timeout(Duration::from_secs(130))?;
            if key != "studio:exact-frame" || v["status"] == "rendering" {
                continue;
            }
            assert_eq!(v["status"], "ready", "{name}: {v}");
            let image = s
                .media
                .serve(tauri::http::Request::get(text(&v["url"])).body(vec![])?);
            s.stop_exact();
            assert_eq!(image.status(), 200);
            // Decode and check for actual contrast. A nonempty PNG can still
            // be a completely blank frame.
            let pixels = worker::capture(
                Command::new(s.python().ok_or("ManimGL environment required")?).args([
                    "-c",
                    r#"import sys,io
from PIL import Image
image=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB")
assert image.size==(854,480),image.size
contrast=max(b-a for a,b in image.getextrema())
assert contrast>25,contrast
print(contrast)"#,
                ]),
                image.into_body(),
                &Default::default(),
                25,
            )?;
            eprintln!("starter {name} 854x480 contrast={}", pixels.trim());
            break;
        }
    }
    Ok(())
}
