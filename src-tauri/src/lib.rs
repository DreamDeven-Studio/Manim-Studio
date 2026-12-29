//! Native host for the Manim Studio editor.
use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::{json, Value as V};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, RwLock},
    time::SystemTime,
};
use uuid::Uuid;
mod ai;
mod audio;
mod ce;
mod dispatch;
mod exact;
mod fonts;
mod imports;
mod library;
mod live;
mod media;
mod migration;
mod projects;
mod recovery;
mod render;
mod worker;
pub type Res<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;
pub type Sink = Arc<dyn Fn(&str, V) + Send + Sync>;
fn stamp(t: SystemTime) -> String {
    DateTime::<Utc>::from(t).to_rfc3339_opts(SecondsFormat::Millis, true)
}
fn now() -> i64 {
    Utc::now().timestamp_millis()
}
fn hash(b: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(b))
}
fn load(p: &Path, default: V) -> Res<V> {
    match fs::read_to_string(p) {
        Ok(s) => Ok(serde_json::from_str(s.trim_start_matches('\u{feff}'))?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(default),
        Err(e) => Err(e.into()),
    }
}
fn save(p: &Path, v: &V) -> Res<()> {
    atomic(p, &serde_json::to_vec_pretty(v)?)
}
fn atomic(p: &Path, b: &[u8]) -> Res<()> {
    let dir = p.parent().ok_or("无效路径")?;
    fs::create_dir_all(dir)?;
    let mut f = tempfile::NamedTempFile::new_in(dir)?;
    f.write_all(b)?;
    f.persist(p)?;
    Ok(())
}
fn name(s: &str) -> Res<&str> {
    segment(s, 235)
}
fn segment(s: &str, limit: usize) -> Res<&str> {
    let s = s.trim();
    if s.is_empty()
        || s.starts_with('.')
        || s.ends_with('.')
        || s.len() > limit
        || s.chars()
            .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
    {
        return Err("请输入有效名称，不能含有路径分隔符或特殊字符。".into());
    }
    Ok(s)
}
fn text(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn truth(v: &V) -> bool {
    v.as_bool().unwrap_or(false)
}
fn num(v: &V) -> f64 {
    v.as_f64().unwrap_or_default()
}
fn merge(dst: &mut V, src: &V) {
    if let Some(map) = src.as_object() {
        for (k, v) in map {
            dst[k] = v.clone()
        }
    }
}
const COPY_EXCLUSIONS: &[&str] = &[
    "__pycache__",
    ".git",
    ".venv",
    ".studio-proxy",
    ".studio-workbench",
    "node_modules",
];
fn skip_item(from: &Path, f: &std::ffi::OsStr, skip: &[&str]) -> bool {
    let parent = from
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    let leaf = f.to_string_lossy();
    skip.contains(&leaf.as_ref())
        || (!skip.is_empty()
            && matches!(
                (parent, leaf.as_ref()),
                (".studio-preview", "proxies" | "live-scene.py")
                    | (
                        ".studio",
                        "cache" | "proposals" | "live-control.json" | "import-source.id"
                    )
                    | (".studio-exports", ".work")
            ))
}
fn copy_tree(from: &Path, to: &Path, skip: &[&str]) -> Res<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let e = entry?;
        let f = e.file_name();
        if skip_item(from, &f, skip) {
            continue;
        }
        let p = to.join(&f);
        if p.is_symlink() || e.file_type()?.is_symlink() {
            return Err("请先移除项目中的符号链接。".into());
        }
        if e.file_type()?.is_dir() {
            copy_tree(&e.path(), &p, skip)?
        } else if e.file_type()?.is_file() {
            if skip.is_empty() {
                fs::copy(e.path(), p)?;
            } else {
                migration::copy_file(&e.path(), &p)?;
            }
        }
    }
    Ok(())
}
pub struct Studio {
    home: PathBuf,
    root: PathBuf,
    runtime: PathBuf,
    active: RwLock<String>,
    settings: RwLock<V>,
    write: Mutex<()>,
    pub media: media::Media,
    jobs: worker::Jobs,
    workers: Mutex<worker::Monitor>,
    live: Mutex<live::Live>,
    transport: Mutex<()>,
    examples: Mutex<()>,
    exact: Mutex<exact::Exact>,
    exact_wake: std::sync::Condvar,
    events: Sink,
    light: std::sync::atomic::AtomicBool,
}
impl Studio {
    pub fn new(home: PathBuf, runtime: PathBuf, events: Sink) -> Res<Arc<Self>> {
        let root = home.join("projects");
        fs::create_dir_all(root.join(".trash"))?;
        let mut settings = json!({"provider":"codex","apiKeyConfigured":false,"baseUrl":"https://api.deepseek.com","model":"deepseek-chat","uiZoom":1,"language":"system","videoFont":"","uiFont":""});
        merge(
            &mut settings,
            &load(&home.join("settings.json"), json!({}))?,
        );
        let active = text(&settings["lastProject"]).to_owned();
        // Lightweight rendering is an explicit choice for this session only.
        let light = false;
        let studio = Arc::new(Self {
            home,
            root,
            runtime,
            active: RwLock::new(active),
            settings: RwLock::new(settings),
            write: Mutex::new(()),
            live: Default::default(),
            transport: Mutex::new(()),
            examples: Mutex::new(()),
            exact: Default::default(),
            exact_wake: Default::default(),
            workers: Default::default(),
            jobs: Default::default(),
            media: Default::default(),
            events,
            light: std::sync::atomic::AtomicBool::new(light),
        });
        studio.prepare_fonts()?;
        studio.seed()?;
        studio.recover_jobs();
        if studio.project().is_err() {
            *studio.active.write().unwrap() = if studio.root.join("Welcome/scene.py").is_file() {
                "Welcome".into()
            } else {
                String::new()
            };
        }
        Ok(studio)
    }
    fn emit(&self, event: &str, data: V) {
        (self.events)(event, data)
    }
    fn log(&self, line: impl Into<String>) {
        self.emit("studio:log", V::String(line.into()))
    }
    fn active(&self) -> String {
        self.active.read().unwrap().clone()
    }
    fn project(&self) -> Res<PathBuf> {
        self.checked_project(&self.active())
    }
    fn checked_project(&self, n: &str) -> Res<PathBuf> {
        let p = self.root.join(name(n)?);
        if !p.join("scene.py").is_file() {
            return Err("找不到项目。".into());
        }
        for item in [
            "",
            "scene.py",
            ".studio",
            ".studio-preview",
            ".history",
            ".studio-exports",
            ".studio-exports/.work",
            ".studio-workbench",
            ".studio/assets",
            ".studio/ggb",
            ".studio/proposals",
            ".studio-preview/proxies",
        ] {
            if p.join(item).is_symlink() {
                return Err("项目中含有无法直接访问的链接。".into());
            }
        }
        Ok(p)
    }
    fn update(&self, patch: V) -> Res<()> {
        let mut settings = self.settings.write().unwrap();
        let mut next = settings.clone();
        merge(&mut next, &patch);
        save(&self.home.join("settings.json"), &next)?;
        *settings = next;
        Ok(())
    }
}
#[cfg(test)]
mod tests;
