use super::*;
use live::quality_flag;
use std::{
    process::{Command, Stdio},
    sync::atomic::Ordering,
    thread,
    time::{Duration, Instant},
};
use worker::{capture, stream, wait, Cancel};

fn video(dir: &Path, prefix: &str) -> Res<PathBuf> {
    for entry in fs::read_dir(dir)? {
        let item = entry?;
        let p = item.path();
        if item.file_type()?.is_dir() && !item.file_name().to_string_lossy().contains("partial") {
            if let Ok(file) = video(&p, prefix) {
                return Ok(file);
            }
        } else if item.file_type()?.is_file()
            && item.file_name().to_string_lossy().starts_with(prefix)
            && matches!(
                p.extension().and_then(|e| e.to_str()),
                Some("mov" | "mp4" | "gif" | "webm")
            )
            && p.metadata()?.len() > 0
        {
            return Ok(p);
        }
    }
    Err("渲染进程没有生成视频。".into())
}
fn options(input: &V) -> V {
    let f = match text(&input["format"]) {
        "mov" | "webm" | "gif" | "png-sequence" => text(&input["format"]),
        _ => "mp4",
    };
    let dim = |k: &str, d: u64| input[k].as_u64().unwrap_or(d).clamp(64, 7680) & !1;
    let fps = input["fps"]
        .as_u64()
        .filter(|n| [24, 30, 60].contains(n))
        .unwrap_or(30);
    json!({"format":f,"width":dim("width",1920),"height":dim("height",1080),"fps":fps,"transparent":truth(&input["transparent"])&&matches!(f,"webm"|"mov"|"png-sequence")})
}
fn finish(
    root: &Path,
    dir: &Path,
    prefix: &str,
    record: &V,
    clips: &[V],
    cancel: &Cancel,
) -> Res<PathBuf> {
    let source = video(dir, prefix)?;
    let format = text(&record["format"]);
    let alpha = truth(&record["transparent"]);
    let mut output = dir.join(format!("converted.{format}"));
    let mut cmd = audio::ffmpeg()?;
    cmd.arg("-i").arg(&source);
    match format {
        "png-sequence" => {
            fs::create_dir_all(&output)?;
            cmd.args(["-threads", "2"])
                .arg(output.join("frame-%06d.png"));
        }
        "webm" => {
            cmd.args([
                "-c:v",
                "libvpx-vp9",
                "-pix_fmt",
                if alpha { "yuva420p" } else { "yuv420p" },
                "-b:v",
                "0",
                "-crf",
                if alpha { "18" } else { "24" },
                "-threads",
                "2",
                "-row-mt",
                "1",
                "-c:a",
                "libopus",
            ]);
            if alpha {
                cmd.args(["-auto-alt-ref", "0", "-metadata:s:v:0", "alpha_mode=1"]);
            }
            cmd.arg(&output);
        }
        "mov" => {
            cmd.args([
                "-c:v",
                "prores_ks",
                "-profile:v",
                if alpha { "4" } else { "3" },
                "-pix_fmt",
                if alpha { "yuva444p10le" } else { "yuv422p10le" },
                "-threads",
                "2",
                "-c:a",
                "pcm_s16le",
            ])
            .arg(&output);
        }
        "gif" => {
            cmd.args([
                "-filter_complex",
                "[0:v]split[a][b];[a]palettegen[p];[b][p]paletteuse",
                "-loop",
                "0",
            ])
            .arg(&output);
        }
        _ => {
            cmd.args(["-c", "copy", "-movflags", "+faststart"])
                .arg(&output);
        }
    }
    capture(&mut cmd, vec![], cancel, 3600)?;
    if clips.iter().any(audible) {
        output = audio::mix(root, clips, &output, format, cancel)?
    }
    let sample = if format == "png-sequence" {
        output.join("frame-000001.png")
    } else {
        output.clone()
    };
    if sample.metadata()?.len() == 0 {
        return Err("成片为空。".into());
    }
    let target = root
        .join(".studio-exports")
        .join(if format == "png-sequence" {
            format!("{prefix}-png")
        } else {
            format!("{prefix}.{format}")
        });
    if target.exists() || cancel.stopped() {
        return Err("导出已取消或目标文件已存在。".into());
    }
    fs::rename(output, &target)?;
    Ok(target)
}
fn audible(v: &V) -> bool {
    !truth(&v["muted"]) && num(&v["gain"]) > 0.
}
impl Studio {
    pub(super) fn history(&self, p: &Path, record: &V) -> Res<()> {
        let _l = self.write.lock().unwrap();
        let file = p.join(".studio/exports.json");
        let mut data = self.export_index(p, true)?;
        let entries = data.as_array_mut().ok_or("无法读取导出历史。")?;
        entries.retain(|v| v["id"] != record["id"]);
        entries.insert(0, record.clone());
        entries.truncate(100);
        save(&file, &data)?;
        self.emit("studio:export-history", data);
        Ok(())
    }
    pub(super) fn render_worker(
        self: &Arc<Self>,
        cmd: &mut Command,
        token: &Cancel,
        progress: Option<(&V, f64)>,
    ) -> Res<()> {
        let mut child = cmd
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .stdin(Stdio::null())
            .spawn()?;
        self.watch(child.id(), token);
        let mut streams = vec![];
        for pipe in [
            Box::new(child.stdout.take().unwrap()) as Box<dyn std::io::Read + Send>,
            Box::new(child.stderr.take().unwrap()),
        ] {
            let host = self.clone();
            let mut rec = progress.map(|(r, t)| (r.clone(), t));
            let mut last = Instant::now() - Duration::from_secs(1);
            streams.push(stream(pipe, move |s| {
                if let Some((ref mut r, t)) = rec {
                    if let Some(elapsed) = s
                        .strip_prefix("MANIM_STUDIO_EXPORT_TIME:")
                        .and_then(|s| s.parse::<f64>().ok())
                    {
                        if last.elapsed().as_millis() >= 150 {
                            r["renderedTime"] = json!(elapsed);
                            r["progressKnown"] = json!(t > 0.);
                            r["progress"] = json!(if t > 0. {
                                (elapsed * 98. / t).min(98.)
                            } else {
                                0.
                            });
                            r["active"] = json!(true);
                            host.emit("studio:export-progress", r.clone());
                            last = Instant::now()
                        }
                        return;
                    }
                }
                if !s.contains("pkg_resources")
                    && !s.contains("it/s")
                    && !s.starts_with("MANIM_STUDIO_")
                {
                    host.log(s)
                }
            }));
        }
        let result = wait(&mut child, token, 86400)?;
        let mut error = String::new();
        for handle in streams {
            error.push_str(&handle.join().unwrap_or_default())
        }
        if !result.success() {
            return Err(error
                .lines()
                .rev()
                .find(|s| s.contains("Error") || s.contains("Exception"))
                .unwrap_or("场景渲染失败，请检查运行日志。")
                .chars()
                .take(360)
                .collect::<String>()
                .into());
        }
        Ok(())
    }
    pub(super) fn export(self: &Arc<Self>, opts: &V) -> Res<V> {
        let p = self.project()?;
        let issue = self.storage_issue();
        if !issue.is_empty() {
            return Err(issue.into());
        }
        let source = fs::read_to_string(p.join("scene.py"))?;
        let scene = text(&opts["sceneName"]).to_string();
        if !projects::scenes(&source).contains(&scene) {
            return Err("未找到要导出的场景。".into());
        }
        if let Some(problem) = library::blocked(&p, &source, &scene)? {
            return Ok(problem);
        }
        let clips = audio::clips(&p, &scene)?;
        let mut rec = options(&opts["exportOptions"]);
        if matches!(text(&rec["format"]), "gif" | "png-sequence") && clips.iter().any(audible) {
            return Err("GIF 和图片序列不支持声音，请选择视频格式。".into());
        }
        let id = Uuid::new_v4().to_string();
        let prefix = format!("{}-{scene}", now());
        let duration = num(&opts["timelineDuration"]);
        merge(
            &mut rec,
            &json!({"id":id,"sceneName":scene,"quality":opts["quality"],"status":"rendering","progress":0,"progressKnown":duration>0.,"renderedTime":0,"createdAt":stamp(SystemTime::now()),"file":null}),
        );
        let work = p.join(".studio-exports/.work");
        fs::create_dir_all(&work)?;
        let dir = recovery::scratch(&work)?;
        let mut cmd = if ce::source_is_ce(&source) {
            atomic(&dir.path().join("scene.py"), source.as_bytes())?;
            self.ce_command(&p, dir.path(), &scene, &prefix, &rec)?
        } else {
            let mut cmd = self.command(&p, "manimgl_bootstrap.py", "export")?;
            cmd.env("MANIM_STUDIO_EXPORT_PROGRESS", "1")
                .args([
                    "scene.py",
                    &scene,
                    quality_flag(text(&opts["quality"])),
                    "-w",
                    "--video_dir",
                ])
                .arg(dir.path())
                .args([
                    "--file_name",
                    &prefix,
                    "-r",
                    &format!("{}x{}", rec["width"], rec["height"]),
                    "--fps",
                    &rec["fps"].to_string(),
                    "--show_animation_progress",
                ]);
            if truth(&rec["transparent"]) {
                cmd.arg("-t");
            }
            cmd
        };
        let token = self.jobs.start("export", false)?;
        self.stop_live();
        self.stop_exact();
        self.jobs.stop("proxy");
        if let Err(e) = self.history(&p, &rec) {
            self.jobs.done("export", &token);
            return Err(e);
        }
        self.emit("studio:scene-status", json!(true));
        self.emit("studio:playback-state",json!({"running":true,"paused":false,"completed":false,"exporting":true,"sceneName":scene,"quality":opts["quality"]}));
        let mut state = rec.clone();
        state["active"] = json!(true);
        self.emit("studio:export-progress", state);
        let host = self.clone();
        thread::spawn(move || {
            let result = (|| -> Res<PathBuf> {
                host.render_worker(&mut cmd, &token, Some((&rec, duration)))?;
                let mut state = rec.clone();
                state["progress"] = json!(99);
                state["active"] = json!(true);
                host.emit("studio:export-progress", state);
                finish(&p, dir.path(), &prefix, &rec, &clips, &token)
            })();
            match result {
                Ok(file) => {
                    rec["status"] = json!("completed");
                    rec["progress"] = json!(100);
                    rec["file"] = json!(file);
                    host.log(format!("已导出 {}", file.display()));
                }
                Err(e) => {
                    rec["status"] = json!(if token.stopped() && token.failure().is_none() {
                        "cancelled"
                    } else {
                        "failed"
                    });
                    rec["error"] = json!(token
                        .failure()
                        .map(str::to_owned)
                        .unwrap_or_else(|| e.to_string()));
                    host.log(format!("导出未完成 · {e}"));
                }
            }
            rec["finishedAt"] = json!(stamp(SystemTime::now()));
            if let Err(e) = host.history(&p, &rec) {
                host.log(e.to_string())
            }
            rec["active"] = json!(false);
            host.emit("studio:scene-status", json!(false));
            host.emit(
                "studio:playback-state",
                json!({"running":false,"paused":false,"completed":false,"exporting":false}),
            );
            host.jobs.done("export", &token);
            host.emit("studio:export-progress", rec);
        });
        Ok(json!({"ok":true,"message":"正在导出动画","id":id}))
    }
    pub(super) fn proxy(self: &Arc<Self>, a: &V, generate: bool) -> Res<V> {
        let _guard = self.transport.lock().unwrap();
        let p = self.project()?;
        let scene = name(text(&a[0]))?.to_owned();
        let q = a[1].as_str().unwrap_or("low").to_owned();
        let key = exact::fingerprint(
            &p,
            &json!([scene, q, self.settings.read().unwrap()["videoFont"]]),
        )?;
        let cache = p.join(".studio-preview/proxies");
        let file = cache.join(format!("{key}.mp4"));
        if file.exists() {
            let url = self.media.file(&file, "video/mp4")?;
            if generate {
                self.jobs.stop("proxy");
                self.emit("studio:proxy-status",json!({"project":self.active(),"scene":scene,"status":"ready","url":url,"message":"播放缓存已就绪"}));
                return Ok(json!({"ok":true,"cached":true}));
            }
            return Ok(json!(url));
        }
        if !generate {
            return Ok(V::Null);
        }
        if self.jobs.active("export")
            || truth(&a[2]["background"])
                && (self.jobs.active("live") || self.light.load(Ordering::Relaxed))
        {
            return Ok(json!({"ok":true,"deferred":true}));
        }
        let source = fs::read_to_string(p.join("scene.py"))?;
        if !projects::scenes(&source).contains(&scene) {
            return Err("找不到场景。".into());
        }
        if let Some(problem) = library::blocked(&p, &source, &scene)? {
            return Ok(problem);
        }
        let issue = self.storage_issue();
        if !issue.is_empty() {
            return Err(issue.into());
        }
        fs::create_dir_all(&cache)?;
        let dir = recovery::scratch(&cache)?;
        let mut cmd = if ce::source_is_ce(&source) {
            atomic(&dir.path().join("scene.py"), source.as_bytes())?;
            let quality = match q.as_str() {
                "low" => "ql",
                "high" => "qh",
                "ultra" => "qk",
                _ => "qm",
            };
            self.ce_command(&p, dir.path(), &scene, "timeline", &json!(quality))?
        } else {
            let mut cmd = self.command(&p, "manimgl_bootstrap.py", "proxy")?;
            cmd.env("MANIM_STUDIO_SCRUB_PROXY", "1")
                .args([
                    "scene.py",
                    &scene,
                    quality_flag(&q),
                    "--fps",
                    "60",
                    "-w",
                    "--video_dir",
                ])
                .arg(dir.path())
                .args(["--file_name", "timeline", "--quiet"]);
            cmd
        };
        let Some(token) = self.jobs.begin("proxy", true, Some(&key))? else {
            return Ok(json!({"ok":true,"shared":true}));
        };
        let project = self.active();
        self.emit("studio:proxy-status",json!({"project":project,"scene":scene,"status":"rendering","message":"正在准备播放缓存…","url":null}));
        let host = self.clone();
        thread::spawn(move || {
            let result = (|| -> Res<String> {
                host.render_worker(&mut cmd, &token, None)?;
                let video = video(dir.path(), "timeline")?;
                if exact::fingerprint(
                    &p,
                    &json!([scene, q, host.settings.read().unwrap()["videoFont"]]),
                )? != key
                {
                    return Err("工程已变化，请刷新缓存。".into());
                }
                if token.stopped() {
                    return Err("操作已取消。".into());
                }
                fs::rename(video, &file)?;
                let mut files = fs::read_dir(cache)?
                    .filter_map(Result::ok)
                    .filter(|e| {
                        e.path().extension().is_some_and(|s| s == "mp4")
                            && e.file_name().len() == 68
                    })
                    .collect::<Vec<_>>();
                files.sort_by_key(|f| {
                    std::cmp::Reverse(f.metadata().and_then(|m| m.modified()).ok())
                });
                for old in files.into_iter().skip(4) {
                    let _ = fs::remove_file(old.path());
                }
                host.media.file(&file, "video/mp4")
            })();
            if host.jobs.done("proxy", &token) {
                // A pressure stop must leave the UI ready to retry. Manual
                // stops and newer renders already removed the old token.
                let mut status = match result {
                    Err(_) if token.stopped() => {
                        json!({"status":"failed","message":token.message(),"url":null})
                    }
                    Ok(url) => json!({"status":"ready","message":"播放缓存已就绪","url":url}),
                    Err(e) => json!({"status":"failed","message":e.to_string(),"url":null}),
                };
                status["project"] = json!(project);
                status["scene"] = json!(scene);
                host.emit("studio:proxy-status", status);
            }
        });
        Ok(json!({"ok":true,"message":"正在生成时间轴代理"}))
    }
    pub(super) fn example(self: &Arc<Self>, source: &str) -> Res<V> {
        let _lock = self.examples.lock().unwrap();
        let scene = projects::scenes(source)
            .into_iter()
            .next()
            .ok_or("找不到示例场景。")?;
        let folder = self.home.join("examples").join(hash(source));
        let output = folder.join("sample.mp4");
        if !output.is_file() {
            let issue = self.storage_issue();
            if !issue.is_empty() {
                return Err(issue.into());
            }
            atomic(&folder.join("scene.py"), source.as_bytes())?;
            let dir = tempfile::tempdir_in(&folder)?;
            let mut cmd = self.command(&folder, "manimgl_bootstrap.py", "library")?;
            cmd.args(["scene.py", &scene, "-l", "-w", "--video_dir"])
                .arg(dir.path())
                .args(["--file_name", "sample", "--quiet"]);
            let token = self.jobs.start("example", true)?;
            let result = self.render_worker(&mut cmd, &token, None);
            self.jobs.done("example", &token);
            result?;
            fs::rename(video(dir.path(), "sample")?, &output)?;
        }
        Ok(json!({"ok":true,"message":"案例已生成","url":self.media.file(&output,"video/mp4")?}))
    }
}
