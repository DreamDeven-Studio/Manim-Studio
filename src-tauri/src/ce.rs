use super::*;
use worker::locate;
pub(super) fn source_is_ce(source: &str) -> bool {
    static CE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    CE.get_or_init(|| regex::Regex::new(r"(?m)^[ \t]*(?:from|import)[ \t]+manim\b").unwrap())
        .is_match(source)
}

impl Studio {
    #[cfg(windows)]
    fn ce_python(&self) -> Option<PathBuf> {
        let root = std::env::var_os("MANIM_STUDIO_CE_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|| self.home.join("ce"));
        let exe = root.join("Scripts/python.exe");
        (exe.is_file() && root.join("Scripts/manim.exe").is_file()).then_some(exe)
    }
    #[cfg(target_os = "macos")]
    fn ce_python(&self) -> Option<PathBuf> {
        let mut roots = vec![
            self.home.join("ce"),
            PathBuf::from(std::env::var_os("HOME")?)
                .join("Library/Application Support/Manim Studio Rust/ce"),
            self.runtime.parent()?.join(".ce"),
        ];
        if let Some(p) = std::env::var_os("MANIM_STUDIO_CE_ROOT") {
            roots.insert(0, p.into())
        }
        if let Some(exe) = locate("manim") {
            roots.push(exe.parent()?.parent()?.into())
        }
        roots
            .into_iter()
            .find(|p| p.join("bin/manim").is_file() && p.join("bin/python3").is_file())
            .map(|p| p.join("bin/python3"))
    }
    pub(super) fn ce_settings(&self, op: &str, data: &V) -> Res<V> {
        if op == "ce-film-inspect" {
            let ce = self.ce_python();
            let mut missing = vec![];
            if ce.is_none() {
                missing.push("Manim Community")
            }
            for exe in ["ffmpeg", "ffprobe"] {
                if locate(exe).is_none() {
                    missing.push(exe)
                }
            }
            let voice = locate(if cfg!(windows) { "powershell" } else { "say" });
            return Ok(
                json!({"ok":missing.is_empty()&&voice.is_some(),"ce":{"ok":missing.is_empty(),"root":ce,"missing":missing},
                "narration":{"ok":voice.is_some(),"root":voice,"missing":if voice.is_some(){json!([])}else{json!(["系统语音"])}},
                "tools":{"ffmpeg":locate("ffmpeg"),"ffprobe":locate("ffprobe"),"latexBin":locate("latex")}}),
            );
        }
        let path = self.project()?.join(".studio/ce-film.json");
        if op == "ce-film-load-settings" {
            let mut out = load(
                &path,
                json!({"narration":"","sceneClass":"","name":"","quality":""}),
            )?;
            out["ok"] = json!(true);
            return Ok(out);
        }
        let out = json!({"ok":true,"narration":data["narration"],"sceneClass":data["sceneClass"],"name":data["name"],"quality":data["quality"],"savedAt":stamp(SystemTime::now())});
        save(&path, &out)?;
        Ok(out)
    }
}
#[cfg(windows)]
use crate::windows::WorkerCommand;
#[cfg(target_os = "macos")]
use std::os::unix::process::CommandExt;
use std::{process::Command, time::Instant};
use worker::{capture, Cancel};

fn timecode(seconds: f64) -> String {
    let n = (seconds * 1000.).round() as u64;
    format!(
        "{:02}:{:02}:{:02},{:03}",
        n / 3600000,
        (n / 60000) % 60,
        (n / 1000) % 60,
        n % 1000
    )
}
fn subtitle(raw: &str) -> String {
    let line = raw
        .trim()
        .replace(['，', '。', '、', '；', '！', '!', ';', '：'], " ")
        .replace('?', "？");
    line.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn split_narration(text: &str) -> Vec<String> {
    let mut result = vec![];
    for part in text.split_inclusive(['\n', '。', '！', '？', '!', '?', '；']) {
        let mut chars = part.trim().chars().collect::<Vec<_>>();
        while !chars.is_empty() {
            let wide = chars
                .iter()
                .any(|&c| ('\u{3400}'..='\u{9fff}').contains(&c));
            let limit = if wide { 16 } else { 42 };
            let mut n = chars.len();
            if n > limit {
                let end = limit.min(n - 3);
                n = (end / 2..end)
                    .rev()
                    .find(|&i| "，、 ,：:".contains(chars[i]))
                    .map(|i| i + 1)
                    .unwrap_or_else(|| {
                        (end / 2..end)
                            .rev()
                            .find(|&i| "但而在就再将和或把为".contains(chars[i]))
                            .unwrap_or(end.min(if wide { 14 } else { 40 }))
                    });
                if n > 0 && "但而把将不没这".contains(chars[n - 1]) {
                    n -= 1
                }
                while n > 2 && chars[n - 1].is_ascii_digit() && chars[n].is_ascii_digit() {
                    n -= 1;
                }
            }
            let phrase = chars.drain(..n).collect::<String>();
            if !subtitle(&phrase).is_empty() {
                result.push(phrase.trim().to_owned())
            }
        }
    }
    result
}
fn seconds(path: &Path, token: &Cancel) -> Res<f64> {
    audio::duration(&audio::probe(path, token)?)
}
fn voiceover(
    narration: &str,
    work: &Path,
    stage: &Path,
    token: &Cancel,
    progress: &dyn Fn(&str),
) -> Res<(f64, String)> {
    let lines = split_narration(narration);
    if lines.is_empty() || lines.len() > 600 {
        return Err("请提供 1 到 600 段旁白。".into());
    }
    let mut manifest = String::new();
    let mut srt = String::new();
    let mut cursor = 0.;
    let saying = locate(if cfg!(windows) { "powershell" } else { "say" })
        .ok_or("未找到本机语音合成程序。")?;
    #[cfg(windows)]
    let voice = std::env::var("MANIM_STUDIO_VOICE").unwrap_or_default();
    #[cfg(target_os = "macos")]
    let voice = std::env::var("MANIM_STUDIO_VOICE").unwrap_or_else(|_| {
        if narration
            .chars()
            .any(|c| ('\u{3400}'..='\u{9fff}').contains(&c))
        {
            "Tingting"
        } else {
            "Samantha"
        }
        .to_owned()
    });
    for (idx, line) in lines.iter().enumerate() {
        progress(&format!("正在合成旁白 {}/{}", idx + 1, lines.len()));
        let leaf = format!("line-{idx}.{}", if cfg!(windows) { "wav" } else { "aiff" });
        let file = work.join(&leaf);
        atomic(&work.join("line.txt"), line.as_bytes())?;
        // Always target a file. This never changes system volume or plays audio.
        let mut say = Command::new(&saying);
        #[cfg(windows)]
say.current_dir(work).env("STUDIO_WAV",&file).env("STUDIO_VOICE",&voice)
 .args(["-NoProfile","-NonInteractive","-Command",r#"$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Speech;$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;try{if($env:STUDIO_VOICE){$s.SelectVoice($env:STUDIO_VOICE)};$s.SetOutputToWaveFile($env:STUDIO_WAV);$s.Speak([IO.File]::ReadAllText((Resolve-Path 'line.txt').Path))}finally{$s.Dispose()}"#]);
        #[cfg(target_os = "macos")]
        say.current_dir(work)
            .arg("-o")
            .arg(&file)
            .arg("-v")
            .arg(&voice)
            .args(["-f", "line.txt"]);
        capture(&mut say, vec![], token, 60)?;
        let duration = seconds(&file, token)?;
        let end = cursor + duration;
        manifest.push_str(&format!("file '{leaf}'\n"));
        srt.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            idx + 1,
            timecode(cursor),
            timecode(end),
            subtitle(line)
        ));
        cursor = end;
    }
    atomic(&work.join("lines.txt"), manifest.as_bytes())?;
    let mut cmd = audio::ffmpeg()?;
    cmd.current_dir(work)
        .args([
            "-f",
            "concat",
            "-safe",
            "1",
            "-i",
            "lines.txt",
            "-ac",
            "1",
            "-ar",
            "48000",
            "-c:a",
            "pcm_s16le",
        ])
        .arg(stage.join("voice.wav"));
    capture(&mut cmd, vec![], token, 360)?;
    atomic(&stage.join("subtitles.srt"), srt.as_bytes())?;
    Ok((seconds(&stage.join("voice.wav"), token)?, voice))
}
impl Studio {
    /// Keep previews, direct exports and narrated films on the same CE renderer.
    /// Override playback settings even when a user has enabled -p in manim.cfg.
    pub(super) fn ce_command(
        &self,
        project: &Path,
        work: &Path,
        scene: &str,
        output: &str,
        opts: &V,
    ) -> Res<Command> {
        let py = self
            .ce_python()
            .ok_or("请先配置 Manim Community 运行库。")?;
        let config = work.join("render.cfg");
        atomic(
            &config,
            b"[CLI]\npreview = False\nlive_preview = False\nshow_in_file_browser = False\n",
        )?;
        let mut cmd = Command::new(&py);
        let mut paths = vec![py.parent().unwrap().to_owned()];
        for exe in ["latex", "dvisvgm", "ffmpeg", "ffprobe"] {
            if let Some(file) = locate(exe) {
                paths.push(file.parent().unwrap().to_owned())
            }
        }
        paths.extend(std::env::split_paths(
            &std::env::var_os("PATH").unwrap_or_default(),
        ));
        cmd.process_group(0)
            .current_dir(project)
            .env("PATH", std::env::join_paths(paths)?)
            .env("PYTHONNOUSERSITE", "1")
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .env("PYTHONPATH", project)
            .env("MPLCONFIGDIR", self.home.join("runtime-data/ce-mpl"))
            .args(["-m", "manim", "--config_file"])
            .arg(config)
            .args(["--disable_caching", "--media_dir"])
            .arg(work.join("media"))
            .args(["--renderer", "cairo"]);
        if let Some(q) = opts.as_str() {
            cmd.arg(format!("-{q}"));
        } else {
            cmd.args([
                "-r",
                &format!("{},{}", opts["width"], opts["height"]),
                "--fps",
                &opts["fps"].to_string(),
            ]);
        }
        let format = if truth(&opts["transparent"]) {
            cmd.arg("--transparent");
            "mov"
        } else {
            "mp4"
        };
        cmd.args(["--format", format, "-o", &format!("{output}.{format}")])
            .arg(work.join("scene.py"))
            .arg(scene);
        Ok(cmd)
    }
    fn ce_render(
        self: &Arc<Self>,
        project: &Path,
        scene: &str,
        q: &str,
        work: &Path,
        token: &Cancel,
    ) -> Res<PathBuf> {
        let mut cmd = self.ce_command(project, work, scene, "screen", &json!(q))?;
        self.render_worker(&mut cmd, token, None)?;
        let videos = work.join("media/videos/scene");
        for sub in fs::read_dir(videos)? {
            let video = sub?.path().join("screen.mp4");
            if video.is_file() && !video.is_symlink() {
                return Ok(video);
            }
        }
        Err("没有找到 CE 输出的画面。".into())
    }
    fn film_worker(self: &Arc<Self>, project: &Path, x: &V, token: &Cancel) -> Res<V> {
        let started = Instant::now();
        let start = now();
        let progress = |message: &str| {
            self.emit("studio:ce-film-progress",json!({"phase":"working","message":message,"active":true,"startedAt":start,"elapsedMs":now()-start}))
        };
        self.ce_python()
            .ok_or("请先配置 Manim Community 运行库。")?;
        let scene = name(text(&x["sceneClass"]))?;
        let q = match text(&x["quality"]) {
            "ql" => "ql",
            "qm" => "qm",
            "qk" => "qk",
            _ => "qh",
        };
        let label = if text(&x["name"]).trim().is_empty() {
            "成片"
        } else {
            name(text(&x["name"]))?
        };
        let source = fs::read_to_string(project.join("scene.py"))?;
        if !projects::scenes(&source).contains(&scene.to_owned()) || !source_is_ce(&source) {
            return Err(
                "请先保存使用 from manim import * 的 Manim CE 场景。ManimGL 场景可在上方直接导出。"
                    .into(),
            );
        }
        let root = project.join(".studio-exports");
        fs::create_dir_all(&root)?;
        let scratch = recovery::scratch(&root.join(".work"))?;
        let stage = tempfile::tempdir_in(scratch.path())?;
        let dest = root.join(format!("{start}-{label}"));
        let work = scratch.path();
        let path = stage.path();
        atomic(&work.join("scene.py"), source.as_bytes())?;
        let (voice, reference) = voiceover(text(&x["narration"]), work, path, token, &progress)?;
        progress("正在渲染 Manim CE 场景…");
        let video = self.ce_render(project, scene, q, work, token)?;
        let natural = seconds(&video, token)?;
        fs::rename(&video, path.join("screen.mp4"))?;
        let pad = (voice - natural).max(0.);
        let full = natural.max(voice);
        let film = format!("{label}.mp4");
        let film = if film == "screen.mp4" {
            "film.mp4".to_owned()
        } else {
            film
        };
        progress("正在合并旁白和画面…");
        let mut cmd = audio::ffmpeg()?;
        cmd.current_dir(path).args([
            "-i",
            "screen.mp4",
            "-i",
            "voice.wav",
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
        ]);
        if pad > 0. {
            cmd.args([
                "-vf",
                &format!("tpad=stop_mode=clone:stop_duration={:.6}", pad + 0.1),
                "-c:v",
                "libx264",
                "-crf",
                "17",
                "-pix_fmt",
                "yuv420p",
                "-threads",
                "2",
            ]);
        } else {
            cmd.args(["-c:v", "copy"]);
        }
        cmd.args([
            "-af",
            "apad",
            "-t",
            &format!("{full:.6}"),
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
        ])
        .arg(path.join(&film));
        capture(&mut cmd, vec![], token, 7200)?;
        let info = audio::probe(&path.join(&film), token)?;
        let duration = audio::duration(&info)?;
        if (duration - full).abs() > 0.15 {
            return Err("合成后的音画时长不一致。".into());
        }
        let out = dest.join(&film);
        if token.stopped() {
            return Err(token.message().into());
        }
        if dest.exists() {
            return Err("同名成片已存在。".into());
        }
        fs::rename(path, &dest)?;
        let (width, height, fps, quality) = match q {
            "ql" => (854, 480, 15, "low"),
            "qm" => (1280, 720, 30, "medium"),
            "qk" => (3840, 2160, 60, "ultra"),
            _ => (1920, 1080, 60, "high"),
        };
        let record = json!({"id":Uuid::new_v4().to_string(),"file":out,"sceneName":scene,"format":"mp4","quality":quality,"width":width,"height":height,"fps":fps,"transparent":false,"progress":100,"status":"completed","createdAt":stamp(SystemTime::now())});
        if let Err(e) = self.history(project, &record) {
            self.log(e.to_string())
        }
        Ok(
            json!({"ok":true,"film":{"video":out,"srt":dest.join("subtitles.srt"),"duration":duration,"srtBurnedIn":false,"videoReencoded":pad>0.,"freezeTailApplied":pad>0.},
            "voice":{"path":dest.join("voice.wav"),"duration":voice,"reference":reference},
            "screen":{"path":dest.join("screen.mp4"),"duration":natural,"natural":natural,"tailHold":pad,"quality":q},"elapsedSeconds":started.elapsed().as_secs_f64()}),
        )
    }
    pub(super) fn film(self: &Arc<Self>, x: &V) -> Res<V> {
        let guard = self.transport.lock().unwrap();
        let issue = self.storage_issue();
        if !issue.is_empty() {
            return Err(issue.into());
        }
        let project = self.project()?;
        let token = self.jobs.start("export", false)?;
        self.stop_live();
        self.stop_exact();
        self.jobs.stop("proxy");
        drop(guard);
        let result = self.film_worker(&project, x, &token);
        self.jobs.done("export", &token);
        self.emit("studio:ce-film-progress",json!({"active":false,"phase":if result.is_ok(){"completed"}else{"failed"},"message":if result.is_ok(){"成片已生成"}else{"出片未完成"}}));
        result
    }
}
#[test]
fn subtitles() {
    assert_eq!(timecode(61.432), "00:01:01,432");
    assert_eq!(subtitle("圆的半径，变大了吗？"), "圆的半径 变大了吗？");
    assert_eq!(split_narration("第一句。第二句？").len(), 2);
}
