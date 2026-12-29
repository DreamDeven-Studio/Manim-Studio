use super::*;
use crate::worker::{capture, locate, Cancel};
use std::{collections::HashSet, f64::consts::PI, process::Command};
fn asset(root: &Path, n: &str) -> Res<PathBuf> {
    if !n.ends_with(".wav")
        || !n
            .trim_end_matches(".wav")
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("音效文件名无效。".into());
    }
    let p = root.join("assets/studio-audio").join(name(n)?);
    if p.is_symlink()
        || root.join("assets").is_symlink()
        || root.join("assets/studio-audio").is_symlink()
    {
        return Err("音频不能指向项目之外。".into());
    }
    Ok(p)
}
fn normalize(root: &Path, clips: &V) -> Res<Vec<V>> {
    let items = clips.as_array().ok_or("音轨格式无效。")?;
    if items.len() > 300 {
        return Err("音效片段不能超过 300 段。".into());
    }
    let mut ids = HashSet::new();
    let mut result = vec![];
    for clip in items {
        let file = asset(root, text(&clip["asset"]))?;
        if !file.is_file() {
            return Err(format!("缺少音效素材 {}", clip["name"]).into());
        }
        let id = clip["id"]
            .as_str()
            .map(String::from)
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        if !ids.insert(id.clone()) {
            return Err("重复的音效片段。".into());
        }
        let mut item = json!({"id":id,"asset":clip["asset"],"name":text(&clip["name"]).chars().take(60).collect::<String>(),"muted":truth(&clip["muted"])});
        for (k, min, max) in [
            ("start", 0., 86400.),
            ("duration", 0.02, 86400.),
            ("offset", 0., 86400.),
            ("gain", 0., 1.),
            ("fadeIn", 0., 30.),
            ("fadeOut", 0., 30.),
        ] {
            item[k] = json!(num(&clip[k]).clamp(min, max));
        }
        result.push(item)
    }
    Ok(result)
}
pub fn clips(root: &Path, scene: &str) -> Res<Vec<V>> {
    let data = load(&root.join(".studio/audio.json"), json!({}))?;
    let v = &data["scenes"][scene];
    if v.is_null() {
        Ok(vec![])
    } else {
        normalize(root, v)
    }
}
// Reproduce the two user-provided application sound presets, including the
// deterministic seeded noise of the collision.
fn preset(impact: bool) -> (Vec<u8>, f64) {
    let duration = if impact { 0.36 } else { 1.8 };
    let count = (duration * 48000.) as u32;
    let mut out = vec![];
    let mut seed = 17u32;
    out.extend(b"RIFF");
    out.extend((count * 2 + 36).to_le_bytes());
    out.extend(b"WAVEfmt ");
    for n in [16u32, 65537, 48000, 96000, 1048578] {
        out.extend(n.to_le_bytes())
    }
    out.extend(b"data");
    out.extend((count * 2).to_le_bytes());
    for i in 0..count {
        let t = i as f64 / 48000.;
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        let noise = (seed as f64 / 4294967296.) * 2. - 1.;
        let s = if impact {
            0.55 * ((2. * PI * (120. * t - 60. * t * t)).sin() * (-20. * t).exp()
                + noise * 0.3 * (-70. * t).exp())
                * (t / 0.002).min(1.)
        } else {
            let a = 2. * PI * t;
            0.16 * (PI * t / duration).sin().powi(2)
                * ((261.63 * a).sin() + 0.5 * (392. * a).sin() + 0.35 * (523.25 * a).sin())
        };
        out.extend(((s.clamp(-1., 1.) * 32767.).round() as i16).to_le_bytes())
    }
    (out, duration)
}
pub fn ffmpeg() -> Res<Command> {
    let mut cmd = Command::new(locate("ffmpeg").ok_or("请先安装 FFmpeg。")?);
    cmd.args([
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-threads",
        "2",
        "-filter_threads",
        "1",
        "-filter_complex_threads",
        "1",
    ]);
    Ok(cmd)
}
pub fn probe(file: &Path, token: &Cancel) -> Res<V> {
    let mut cmd = Command::new(locate("ffprobe").ok_or("需要 FFprobe。")?);
    cmd.args(["-v","error","-show_entries","format=duration:stream=codec_type,width,height,pix_fmt,codec_name,nb_frames,r_frame_rate,avg_frame_rate","-of","json"]).arg(file);
    Ok(serde_json::from_str(&capture(
        &mut cmd,
        vec![],
        token,
        30,
    )?)?)
}
pub fn duration(info: &V) -> Res<f64> {
    let seconds = text(&info["format"]["duration"]).parse::<f64>()?;
    if !seconds.is_finite() || seconds <= 0. {
        return Err("无法读取媒体时长。".into());
    }
    Ok(seconds)
}
impl Studio {
    pub(super) fn audio(&self, op: &str, a: &V) -> Res<V> {
        let root = self.project()?;
        let r = &a[0];
        let scene = name(text(&r["scene"]))?;
        if r["project"] != self.active() {
            return Err("工程已切换，请重新操作。".into());
        }
        let url = |mut c: V| -> Res<V> {
            c["url"] = json!(self
                .media
                .file(&asset(&root, text(&c["asset"]))?, "audio/wav")?);
            Ok(c)
        };
        match op {
            "audio-load" => Ok(V::Array(
                clips(&root, scene)?
                    .into_iter()
                    .map(url)
                    .collect::<Res<_>>()?,
            )),
            "audio-save" => {
                let _lock = self.write.lock().unwrap();
                let file = root.join(".studio/audio.json");
                let mut data = load(&file, json!({"version":1,"scenes":{}}))?;
                let normalized = normalize(&root, &a[1])?;
                data["scenes"][scene] = json!(normalized);
                save(&file, &data)?;
                Ok(json!(normalized))
            }
            "audio-add" => {
                let kind = text(&a[1]);
                let id = Uuid::new_v4().to_string();
                let (file, label, secs, gain, fade) = match kind {
                    "opening" | "impact" => {
                        let impact = kind == "impact";
                        let (data, secs) = preset(impact);
                        let file = format!("builtin-{kind}-v1.wav");
                        let path = asset(&root, &file)?;
                        if !path.exists() {
                            atomic(&path, &data)?
                        }
                        (
                            file,
                            if impact { "撞击" } else { "开场" }.to_owned(),
                            secs,
                            0.8,
                            0.03,
                        )
                    }
                    "import" => {
                        let Some(p) = rfd::FileDialog::new()
                            .add_filter("音频", &["wav", "mp3", "m4a", "aac", "ogg", "flac"])
                            .pick_file()
                        else {
                            return Ok(V::Null);
                        };
                        if p.metadata()?.len() > 200 << 20 {
                            return Err("音频文件超过 200 MiB。".into());
                        }
                        let file = format!("{id}.wav");
                        let path = asset(&root, &file)?;
                        fs::create_dir_all(path.parent().unwrap())?;
                        let mut cmd = ffmpeg()?;
                        cmd.arg("-i")
                            .arg(&p)
                            .args([
                                "-vn",
                                "-ac",
                                "1",
                                "-ar",
                                "48000",
                                "-t",
                                "3600",
                                "-c:a",
                                "pcm_s16le",
                            ])
                            .arg(&path);
                        let token = Cancel::default();
                        capture(&mut cmd, vec![], &token, 300)?;
                        (
                            file,
                            p.file_stem()
                                .unwrap_or_default()
                                .to_string_lossy()
                                .into_owned(),
                            duration(&probe(&path, &token)?)?,
                            1.,
                            0.,
                        )
                    }
                    _ => return Err("不支持的音效。".into()),
                };
                url(normalize(&root,&json!([{"id":id,"name":label,"asset":file,"duration":secs,"start":a[2],"gain":gain,"fadeOut":fade}]))?.remove(0))
            }
            _ => Err("不支持的音频操作。".into()),
        }
    }
}
pub fn mix(root: &Path, clips: &[V], input: &Path, format: &str, token: &Cancel) -> Res<PathBuf> {
    let info = probe(input, token)?;
    let total = duration(&info)?;
    let mut cmd = ffmpeg()?;
    cmd.arg("-i").arg(input);
    let mut labels = String::new();
    let mut filters = vec![];
    if info["streams"]
        .as_array()
        .is_some_and(|s| s.iter().any(|v| v["codec_type"] == "audio"))
    {
        labels.push_str("[0:a]")
    }
    let mut count = 0;
    for c in clips {
        let at = num(&c["start"]);
        if truth(&c["muted"]) || num(&c["gain"]) <= 0. || at >= total {
            continue;
        }
        count += 1;
        let i = count;
        cmd.arg("-i").arg(asset(root, text(&c["asset"]))?);
        let len = num(&c["duration"]).min(total - at);
        let mut filter = format!(
            "[{i}:a]atrim=start={}:duration={len},asetpts=PTS-STARTPTS,volume={}",
            num(&c["offset"]),
            num(&c["gain"])
        );
        let fade = num(&c["fadeIn"]).min(len);
        if fade > 0. {
            filter += &format!(",afade=t=in:d={fade}")
        }
        let fade = num(&c["fadeOut"]).min(len);
        if fade > 0. {
            filter += &format!(",afade=t=out:st={}:d={fade}", len - fade)
        }
        filter += &format!(",adelay={}:all=1[a{i}]", (at * 1000.).round());
        filters.push(filter);
        labels += &format!("[a{i}]");
    }
    if count == 0 {
        return Ok(input.into());
    }
    filters.push(format!("{labels}amix=inputs={}:normalize=0,alimiter=limit=0.95:level=0:latency=1,apad,atrim=duration={total}[mix]",labels.matches('[').count()));
    let out = input.with_file_name(format!("mixed.{format}"));
    cmd.arg("-filter_complex")
        .arg(filters.join(";"))
        .args([
            "-map",
            "0:v:0",
            "-map",
            "[mix]",
            "-c:v",
            "copy",
            "-c:a",
            if format == "webm" { "libopus" } else { "aac" },
            "-b:a",
            "192k",
            "-t",
        ])
        .arg(total.to_string())
        .arg(&out);
    capture(&mut cmd, vec![], token, 3600)?;
    Ok(out)
}
