//! Browse the public lesson repository. Pin all files to the tree's commit,
//! stage an entire import first and never execute code while inspecting it.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use regex::Regex;
use reqwest::blocking::Client;
use std::{
    collections::{BTreeMap, BTreeSet},
    io::Read,
    time::Duration,
};
const TREE: &str = "https://api.github.com/repos/3b1b/videos/git/trees/master?recursive=1";
const RAW: &str = "https://raw.githubusercontent.com/3b1b/videos/";
fn client() -> Res<Client> {
    Ok(Client::builder()
        .user_agent("Manim-Studio-Rust/2")
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(55))
        .redirect(reqwest::redirect::Policy::none())
        .build()?)
}
fn get(client: &Client, url: &str, max: u64) -> Res<Vec<u8>> {
    // A GET is safe to restart on a dropped connection. Never loop on
    // authorization errors or rate limiting. The caller can use the snapshot.
    let mut attempt = 0;
    loop {
        let response = client
            .get(url)
            .send()
            .and_then(reqwest::blocking::Response::error_for_status);
        match response {
            Ok(response) => {
                let mut buffer = vec![];
                match response.take(max + 1).read_to_end(&mut buffer) {
                    Ok(_) if buffer.len() as u64 > max => return Err("远程文件太大。".into()),
                    Ok(_) => return Ok(buffer),
                    Err(error) if attempt != 0 => return Err(error.into()),
                    Err(_) => {}
                }
            }
            Err(error)
                if attempt != 0
                    || !(error.is_connect()
                        || error.is_timeout()
                        || error.status().is_some_and(|s| s.is_server_error())) =>
            {
                return Err(error.into())
            }
            Err(_) => {}
        }
        attempt += 1;
        std::thread::sleep(Duration::from_millis(400));
    }
}
fn safe_relative(path: &str) -> bool {
    !path.is_empty()
        && path.len() < 800
        && path.split('/').all(|s| name(s).is_ok() && s == s.trim())
}
fn year(value: &str) -> bool {
    value.len() == 5 && value.starts_with("_20") && value[1..].bytes().all(|c| c.is_ascii_digit())
}
struct Catalog {
    commit: String,
    folders: BTreeSet<String>,
    files: BTreeMap<String, u64>,
    cache: PathBuf,
    client: Client,
    snapshot: bool,
}
impl Catalog {
    fn load(home: &Path) -> Res<Self> {
        let cache = home.join("github/3b1b");
        let file = cache.join("index.json");
        let client = client()?;
        let recent = file
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|m| m.elapsed().ok())
            .is_some_and(|d| d.as_secs() < 3600);
        let mut index = load(&file, V::Null).unwrap_or_default();
        let mut snapshot = false;
        if !recent || index.is_null() {
            match get(&client, TREE, 8 << 20) {
                Ok(data) => {
                    let new: V = serde_json::from_slice(&data)?;
                    if new["truncated"] == true || !new["tree"].is_array() {
                        return Err("GitHub 目录不完整，请稍后再试。".into());
                    }
                    atomic(&file, &data)?;
                    index = new;
                }
                Err(_) => {
                    snapshot = true;
                    if index.is_null() {
                        index = serde_json::from_str(include_str!("../lessons-index.json"))?;
                    }
                }
            }
        }
        let commit = text(&index["sha"]).to_owned();
        if commit.len() != 40 || !commit.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err("GitHub 版本号无效。".into());
        }
        let mut folders = BTreeSet::new();
        let mut files = BTreeMap::new();
        for item in index["tree"].as_array().ok_or("目录为空。")? {
            let p = text(&item["path"]);
            if !safe_relative(p) {
                continue;
            }
            if item["type"] == "tree" {
                folders.insert(p.to_owned());
            }
            if item["type"] == "blob" && item["mode"] != "120000" {
                files.insert(p.to_owned(), item["size"].as_u64().unwrap_or(0));
            }
        }
        Ok(Self {
            cache: cache.join(&commit),
            commit,
            folders,
            files,
            client,
            snapshot,
        })
    }
    fn read(&self, path: &str) -> Res<Vec<u8>> {
        let Some(&size) = self.files.get(path) else {
            return Err("这个文件不在官方目录中。".into());
        };
        if size > 12 << 20 || !allowed(path) {
            return Err("此文件不能自动导入。".into());
        }
        let cache = self.cache.join(hash(path));
        if let Ok(data) = fs::read(&cache) {
            if data.len() as u64 == size {
                return Ok(data);
            }
        }
        let mut url = url::Url::parse(RAW)?;
        url.path_segments_mut()
            .unwrap()
            .pop_if_empty()
            .push(&self.commit)
            .extend(path.split('/'));
        let mut result = get(&self.client, url.as_str(), 12 << 20);
        if result.is_err() {
            let mut raw = url::Url::parse("https://api.github.com/repos/3b1b/videos/contents/")?;
            raw.path_segments_mut()
                .unwrap()
                .pop_if_empty()
                .extend(path.split('/'));
            raw.query_pairs_mut().append_pair("ref", &self.commit);
            if let Ok(bytes) = get(&self.client, raw.as_str(), 18 << 20) {
                let response: V = serde_json::from_slice(&bytes)?;
                if response["encoding"] == "base64" {
                    result =
                        Ok(STANDARD
                            .decode(text(&response["content"]).replace(['\r', '\n'], ""))?);
                }
            }
        }
        let data = result?;
        if data.len() as u64 != size {
            return Err(format!("文件 {path} 下载不完整。").into());
        }
        atomic(&cache, &data)?;
        Ok(data)
    }
    fn projects(&self, y: &str) -> Res<Vec<String>> {
        if !year(y) || !self.folders.contains(y) {
            return Err("年份目录无效。".into());
        }
        Ok(self
            .folders
            .iter()
            .filter_map(|path| {
                path.strip_prefix(&format!("{y}/"))
                    .filter(|p| !p.contains('/'))
                    .map(String::from)
            })
            .collect())
    }
    fn files(&self, y: &str, p: &str) -> Res<Vec<String>> {
        if !self.projects(y)?.iter().any(|k| k == p) {
            return Err("项目目录无效。".into());
        }
        let mut scripts: Vec<_> = self
            .files
            .keys()
            .filter_map(|path| {
                path.strip_prefix(&format!("{y}/{p}/"))
                    .filter(|v| v.ends_with(".py"))
                    .map(String::from)
            })
            .collect();
        let main = Regex::new(r"(?i)(^|/)(main|part\d*|chapter\d*)\.py$")?;
        scripts.sort_by_key(|n| {
            if main.is_match(n) {
                0
            } else if n.contains("supplement") {
                2
            } else {
                1
            }
        });
        Ok(scripts)
    }
    fn browse(&self, input: &str) -> Res<V> {
        let target = url::Url::parse(if input.trim().is_empty() {
            "https://github.com/3b1b/videos"
        } else {
            input.trim()
        })?;
        if target.host_str() != Some("github.com")
            || target.scheme() != "https"
            || target.password().is_some()
            || !target.username().is_empty()
        {
            return Err("请输入官方 github.com/3b1b/videos 链接。".into());
        }
        let path = target.path().trim_matches('/');
        if path != "3b1b/videos" && !path.starts_with("3b1b/videos/") {
            return Err("请使用 3b1b/videos 的项目链接。".into());
        }
        let parts: Vec<_> = path.split('/').collect();
        let idx = parts.iter().position(|s| year(s));
        let years: Vec<_> = self.folders.iter().rev().filter(|s| year(s)).collect();
        let y = idx
            .and_then(|i| parts.get(i).copied())
            .filter(|s| self.folders.contains(*s))
            .or_else(|| years.first().map(|s| s.as_str()))
            .ok_or("未找到年份目录。")?;
        let projects = self.projects(y)?;
        let p = idx
            .and_then(|i| parts.get(i + 1).copied())
            .filter(|v| projects.iter().any(|n| n == v));
        let files = if let Some(p) = p {
            self.files(y, p)?
        } else {
            vec![]
        };
        let entry = idx
            .and_then(|i| parts.get(i + 2..))
            .map(|v| v.join("/"))
            .filter(|v| files.contains(v));
        Ok(
            json!({"ok":true,"repository":"3b1b/videos","snapshot":self.snapshot,"revision":self.commit,"years":years,"selectedYear":y,"projects":projects,"selectedProject":p,"sourceFiles":files,"selectedEntry":entry}),
        )
    }
    fn entry(&self, y: &str, p: &str, desired: &str) -> Res<(String, String)> {
        let files = self.files(y, p)?;
        let entry = if desired.is_empty() {
            files.first().ok_or("没有可编辑的场景文件。")?
        } else {
            files
                .iter()
                .find(|k| *k == desired)
                .ok_or("入口文件无效。")?
        };
        let source = String::from_utf8(self.read(&format!("{y}/{p}/{entry}"))?)?;
        Ok((entry.clone(), source))
    }
}
fn allowed(s: &str) -> bool {
    matches!(
        Path::new(s).extension().and_then(|e| e.to_str()),
        Some(
            "py" | "json"
                | "glsl"
                | "wgsl"
                | "md"
                | "csv"
                | "yml"
                | "yaml"
                | "txt"
                | "svg"
                | "png"
                | "jpg"
                | "jpeg"
                | "webp"
                | "obj"
                | "mtl"
                | "tif"
                | "dat"
        )
    )
}
fn blocks(source: &str) -> Vec<(&str, &str, &str)> {
    let pattern = Regex::new(r"(?m)^class[ \t]+([\w]+)\s*\(([^)]*)\)\s*:").unwrap();
    let matches: Vec<_> = pattern.captures_iter(source).collect();
    let mut blocks: Vec<(&str, &str, &str)> = vec![];
    for (i, c) in matches.iter().enumerate() {
        let name = c.get(1).unwrap().as_str();
        let base = c.get(2).unwrap().as_str().trim();
        let body = &source[c.get(0).unwrap().start()
            ..matches
                .get(i + 1)
                .map_or(source.len(), |next| next.get(0).unwrap().start())];
        if base.contains("Scene")
            || base.ends_with("EndScreen")
            || base == "ExternallyAnimatedScene"
            || body.contains("def construct(")
            || blocks.iter().any(|(s, _, _)| base == *s)
        {
            blocks.push((name, base, body))
        }
    }
    blocks
}
pub(super) fn scene_names(source: &str) -> Vec<String> {
    blocks(source)
        .into_iter()
        .map(|(n, _, _)| n.to_owned())
        .collect()
}
fn analyze(y: &str, p: &str, entry: &str, source: &str) -> V {
    let math=Regex::new(r"\b(NumberPlane|Axes|ThreeDAxes|Vector|VectorField|Surface|Sphere|Graph|Matrix|Tex|DecimalNumber|ComplexPlane)\b").unwrap();
    let dialogue = Regex::new(
        r"(?i)TeacherStudentsScene|PiCreatureScene|\.says\(|change_students|teacher|students",
    )
    .unwrap();
    let end = Regex::new(r"(?i)EndScreen|Credits|Thumbnail|TitleCard|Patreon").unwrap();
    let trans = Regex::new(r"Transition|Pause|WaitWhat|Words|Write[A-Z]|SimpleImplies").unwrap();
    let cap = Regex::new(r"([a-z0-9])([A-Z])").unwrap();
    let title = |name: &str| cap.replace_all(name, "$1 $2").replace(['_', '-'], " ");
    let mut scenes = vec![];
    for (i, (name, base, body)) in blocks(source).into_iter().enumerate() {
        let symbols = math.find_iter(body).count();
        let plays = body.matches("self.play(").count();
        let (kind, label, score) = if end.is_match(body) {
            ("ending", "片尾/封面", 10)
        } else if dialogue.is_match(body) {
            ("dialogue", "人物对白", 38)
        } else if body.contains("Code(")
            || body.contains("ExternallyAnimatedScene")
            || body.contains("CodeSnippet")
        {
            ("supplement", "补充素材", 45)
        } else if trans.is_match(name) && symbols == 0 {
            ("transition", "过场说明", 27)
        } else {
            ("teaching", "核心教学", 72)
        };
        let importance = (score + (symbols * 3).min(16) + plays.min(10)).min(99);
        let summary = format!("{label}，含 {symbols} 处图形或公式引用、{plays} 次动画调用。");
        scenes.push(json!({"name":name,"base":base,"title":title(name),"originalIndex":i,"category":kind,"categoryLabel":label,"importance":importance,"summary":summary}));
    }
    scenes.sort_by_key(|s| std::cmp::Reverse(s["importance"].as_u64()));
    let count = scenes
        .iter()
        .filter(|v| v["category"] == "teaching")
        .count();
    let summary = format!("找到 {} 个场景，含 {count} 个主要教学场景。", scenes.len());
    json!({"id":format!("{y}/{p}/{entry}"),"year":y,"project":p,"entry":entry,"title":title(p),"summary":summary,"analyzer":"rules","analyzedAt":stamp(SystemTime::now()),"sourceHash":hash(source),"scenes":scenes})
}
type Asset = (String, String, String);
fn scan(source: &str) -> BTreeSet<Asset> {
    let mut assets = BTreeSet::new();
    if ["PiCreature", "Randolph", "Mortimer", "TeacherStudentsScene"]
        .iter()
        .any(|s| source.contains(s))
    {
        let modes = Regex::new(r#"(?:mode\s*=\s*|\.change\(\s*)["']([\w-]+)["']"#).unwrap();
        for mode in ["plain".to_owned()]
            .into_iter()
            .chain(modes.captures_iter(source).map(|c| c[1].to_owned()))
        {
            if name(&mode).is_ok() {
                assets.insert((
                    "pi-creature".to_owned(),
                    mode.clone(),
                    format!("images/pi_creature/svg/{mode}.svg"),
                ));
            }
        }
    }
    let constructors=Regex::new(r#"(?s)\b(ImageMobject|SVGMobject|TexturedSurface|ImageMobjectFromCamera|ThreeDImageMobject|OpenGLImageMobject)\s*\(([^)]{0,500})\)"#).unwrap();
    let literals = Regex::new(r#"["']([^"'{}\n\\]+)["']"#).unwrap();
    for c in constructors.captures_iter(source) {
        for attr in literals
            .captures_iter(&c[2])
            .take(if &c[1] == "TexturedSurface" { 2 } else { 1 })
        {
            let original = &attr[1];
            if !safe_relative(original) || original.starts_with('#') {
                continue;
            }
            let leaf = Path::new(original)
                .file_stem()
                .and_then(|n| n.to_str())
                .unwrap_or("");
            if name(leaf).is_err() {
                continue;
            }
            let ext = Path::new(original)
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or(if &c[1] == "SVGMobject" { "svg" } else { "png" });
            if !matches!(ext, "jpg" | "jpeg" | "svg" | "png" | "webp" | "tif") {
                continue;
            }
            let group = if ext == "svg" { "vector" } else { "raster" };
            assets.insert((
                "asset".into(),
                original.into(),
                format!("images/{group}/{leaf}.{ext}"),
            ));
        }
    }
    assets
}
fn placeholder(vector: bool) -> Res<Vec<u8>> {
    if !vector {
        return Ok(STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/6H3QWQAAAABJRU5ErkJggg==")?);
    }
    let mut svg = String::from(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" data-studio-placeholder="1">"##,
    );
    for i in 0..8 {
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="68" height="80" fill="#738295"/>"##,
            8 + i % 4 * 78,
            8 + i / 4 * 96
        ));
    }
    svg.push_str("</svg>");
    Ok(svg.into_bytes())
}
fn asset_parent(project: &Path, target: &str) -> Res<PathBuf> {
    if !safe_relative(target) {
        return Err("无效的素材路径。".into());
    }
    let mut dest = project.to_owned();
    for part in target.split('/') {
        dest.push(part);
        if dest.is_symlink() {
            return Err("素材目录有外部链接。".into());
        }
    }
    Ok(dest)
}
fn material(client: &Client, key: &str, kind: &str, ext: &str) -> Option<(Vec<u8>, String)> {
    let url=match (key,kind){
        ("EarthTextureMap",_)=>"https://upload.wikimedia.org/wikipedia/commons/thumb/4/4d/Whole_world_-_land_and_oceans.jpg/1280px-Whole_world_-_land_and_oceans.jpg".to_owned(),
        ("NightEarthTextureMap",_)=>"https://upload.wikimedia.org/wikipedia/commons/thumb/b/ba/The_earth_at_night.jpg/1280px-The_earth_at_night.jpg".to_owned(),
        (_,"pi-creature") if key.chars().all(|c|c.is_ascii_alphanumeric()||matches!(c,'-'|'_'))=>format!("https://www.3blue1brown.com/images/pi-creatures/{key}.svg"),
        _=>return None,
    };
    let data = get(client, &url, 12 << 20).ok()?;
    if ext == "svg" {
        let s = std::str::from_utf8(&data).ok()?.to_ascii_lowercase();
        if !s.contains("<svg")
            || s.contains("<script")
            || s.contains("<!entity")
            || s.contains("<html")
        {
            return None;
        }
    } else if !data.starts_with(&[0xff, 0xd8]) {
        return None;
    }
    Some((data, url))
}
fn resolve(project: &Path, placeholders: bool, catalog: Option<&Catalog>) -> Res<V> {
    let manifest = project.join(".studio/dependencies.json");
    let previous = load(&manifest, V::Null)?;
    let scene = fs::read_to_string(project.join("scene.py"))?;
    let mut assets = scan(&scene);
    let mut missing = vec![];
    let mut resolved = vec![];
    let mut standins = vec![];
    let client = client()?;
    for (kind, key, mut target) in std::mem::take(&mut assets) {
        let leaf = Path::new(&key)
            .file_stem()
            .and_then(|v| v.to_str())
            .unwrap_or(&key);
        if matches!(key.as_str(), "EarthTextureMap" | "NightEarthTextureMap") {
            target = format!("images/raster/{leaf}.jpg")
        }
        let mut file = asset_parent(project, &target)?;
        let mut origin = "project".to_owned();
        let mut substitute = false;
        if !file.is_file() && kind == "asset" {
            let mut variants = vec![key.clone()];
            if !target.ends_with(".svg") {
                variants.extend(
                    ["jpeg", "jpg", "png", "webp"].map(|ext| format!("images/raster/{leaf}.{ext}")),
                );
            }
            if let Some(p) = variants
                .iter()
                .find(|s| asset_parent(project, s).is_ok_and(|v| v.is_file()))
            {
                target = p.clone();
                file = asset_parent(project, p)?;
            }
        }
        if file.is_file() {
            substitute = previous["placeholders"].as_array().is_some_and(|items| {
                items.iter().any(|v| {
                    v["target"] == target && v["sha"] == hash(fs::read(&file).unwrap_or_default())
                })
            });
        } else if let Some(repo) = catalog {
            let ext = if target.ends_with(".svg") {
                "svg"
            } else {
                "jpg"
            };
            if let Some((data, url)) = material(&client, &key, &kind, ext) {
                atomic(&file, &data)?;
                origin = url;
            } else if kind == "asset" {
                if let Some(p) = repo
                    .files
                    .keys()
                    .find(|p| Path::new(p).file_name() == file.file_name())
                {
                    if let Ok(data) = repo.read(p) {
                        atomic(&file, &data)?;
                        origin = p.to_owned()
                    }
                }
            }
        }
        if !file.is_file() && placeholders {
            if !target.ends_with(".svg") {
                target = format!("images/raster/{leaf}.png");
                file = asset_parent(project, &target)?;
            }
            if !file.exists() {
                atomic(&file, &placeholder(target.ends_with(".svg"))?)?;
                substitute = true
            }
        }
        if substitute {
            standins.push(json!({"kind":kind,"name":key,"target":target,"placeholder":true,"sha":hash(fs::read(file)?)}))
        } else if file.is_file() {
            resolved.push(json!({"kind":kind,"name":key,"source":origin,"target":target}))
        } else {
            missing.push(json!({"kind":kind,"name":key,"target":target}))
        }
    }
    let report = json!({"version":2,"checkedAt":stamp(SystemTime::now()),"sourceHash":hash(&scene),"resolved":resolved,"missing":missing,"placeholders":standins});
    save(&manifest, &report)?;
    Ok(report)
}
pub(super) fn blocked(project: &Path, source: &str, scene: &str) -> Res<Option<V>> {
    let file = project.join(".studio/dependencies.json");
    if !file.is_file() {
        return Ok(None);
    }
    let report = load(&file, V::Null)?;
    if report["missing"] == json!([]) && report["sourceHash"] == hash(source) {
        return Ok(None);
    }
    let part = blocks(source)
        .into_iter()
        .find(|(key, _, _)| *key == scene)
        .map_or(source, |(_, _, b)| b);
    let mut missing = vec![];
    for (kind, key, target) in scan(part) {
        let actual = report["resolved"]
            .as_array()
            .into_iter()
            .flatten()
            .chain(report["placeholders"].as_array().into_iter().flatten())
            .find(|v| v["name"] == key && v["kind"] == kind)
            .and_then(|v| v["target"].as_str())
            .unwrap_or(&target);
        if !asset_parent(project, actual)?.is_file() {
            missing.push(json!({"kind":kind,"name":key,"target":target}))
        }
    }
    Ok(if missing.is_empty() {
        None
    } else {
        Some(
            json!({"ok":false,"code":"DEPENDENCIES_MISSING","missing":missing,"message":format!("当前场景缺少 {} 个素材，预览已暂停。",missing.len())}),
        )
    })
}
impl Studio {
    fn clone_lesson(&self, catalog: &Catalog, x: &V) -> Res<V> {
        let y = text(&x["year"]);
        let p = text(&x["project"]);
        let (entry, source) = catalog.entry(y, p, text(&x["entry"]))?;
        let mut analysis = analyze(y, p, &entry, &source);
        if x["analysis"]["sourceHash"] == analysis["sourceHash"]
            && x["analysis"]["analyzer"] == "ai"
            && x["analysis"]["scenes"].is_array()
        {
            analysis = x["analysis"].clone();
            analysis.as_object_mut().unwrap().remove("source");
        }
        let order: Vec<_> = analysis["scenes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["name"].clone())
            .collect();
        if order.is_empty() {
            return Err("这个文件没有可用的场景，请选择其他入口。".into());
        }
        let folder = format!("{y}/{p}");
        let mut files: Vec<_> = catalog
            .files
            .iter()
            .filter(|(path, _)| {
                allowed(path)
                    && (path.starts_with(&format!("{folder}/"))
                        || path.starts_with("custom/")
                        || *path == "manim_imports_ext.py")
            })
            .collect();
        let imports = Regex::new(r"(?m)^(?:from|import)\s+(_20\d\d\.[\w.]+)")?;
        let deps: BTreeSet<_> = imports
            .captures_iter(&source)
            .map(|c| format!("{}.py", c[1].replace('.', "/")))
            .collect();
        for (key, size) in &catalog.files {
            if deps.contains(key) && !files.iter().any(|(f, _)| *f == key) {
                files.push((key, size));
            }
        }
        if files.len() > 300 || files.iter().map(|(_, s)| **s).sum::<u64>() > 100 << 20 {
            return Err("项目超出自动导入上限。".into());
        }
        let stage = tempfile::Builder::new()
            .prefix(".lesson-")
            .tempdir_in(&self.root)?;
        let dest = stage.path();
        for chunk in files.chunks(4) {
            std::thread::scope(|scope| -> Res<()> {
                let tasks: Vec<_> = chunk
                    .iter()
                    .map(|(path, _)| {
                        scope.spawn(move || -> Res<()> {
                            atomic(&dest.join(path), &catalog.read(path)?)
                        })
                    })
                    .collect();
                for task in tasks {
                    task.join().map_err(|_| "下载任务已中断。")??
                }
                Ok(())
            })?;
        }
        atomic(&dest.join("scene.py"), source.as_bytes())?;
        atomic(&dest.join("custom_config.yml"),b"directories:\n  mirror_module_path: true\n  removed_mirror_prefix: './'\n  base: './'\n  subdirs:\n    raster_images: 'images/raster'\n    vector_images: 'images/vector'\n    pi_creature_images: 'images/pi_creature/svg'\n    sounds: 'sounds'\n    data: 'data'\n    temporary_storage: '.studio/cache'\n")?;
        let dependencies = resolve(dest, false, Some(catalog))?;
        let _lock = self.write.lock().unwrap();
        let fallback = format!("{} {}", p.replace(['-', '_'], " "), &y[1..]);
        let n = self.unique(
            x["name"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&fallback),
        )?;
        save(
            &dest.join(".studio/project.json"),
            &json!({"createdAt":stamp(SystemTime::now()),"archived":false,"sceneOrder":order,"sceneAnalysis":analysis,"defaultScene":order[0],
            "source":{"provider":"github","repository":"3b1b/videos","ref":catalog.commit,"path":folder,"entry":entry,"url":format!("https://github.com/3b1b/videos/tree/{}/{folder}",catalog.commit)}}),
        )?;
        fs::rename(dest, self.root.join(&n))?;
        Ok(
            json!({"ok":true,"name":n,"data":self.list()?,"downloadedFiles":files.len(),"selectedEntry":entry,"dependencies":dependencies}),
        )
    }
    pub(super) fn lessons(&self, op: &str, a: &V) -> Res<V> {
        let y = text(&a[0]);
        let p = text(&a[1]);
        if op == "resolve-3b1b-dependencies" {
            let dir = if y.is_empty() {
                self.project()?
            } else {
                self.checked_project(y)?
            };
            let meta = load(&dir.join(".studio/project.json"), V::Null)?;
            if meta["source"]["repository"] != "3b1b/videos"
                && !dir.join(".studio/dependencies.json").exists()
            {
                return Err("请先导入项目。".into());
            }
            let placeholders = truth(&a[1]);
            let catalog = if placeholders {
                None
            } else {
                Catalog::load(&self.home).ok()
            };
            let report = resolve(&dir, placeholders, catalog.as_ref())?;
            return Ok(
                json!({"ok":report["missing"]==json!([]),"report":report,"message":if report["missing"]==json!([]){"素材已就绪。"}else{"仍有素材缺失。"}}),
            );
        }
        let catalog = Catalog::load(&self.home)?;
        match op {
            "browse-3b1b" => catalog.browse(y),
            "list-3b1b-year" => Ok(json!({"ok":true,"projects":catalog.projects(y)?})),
            "list-3b1b-files" => Ok(json!({"ok":true,"sourceFiles":catalog.files(y,p)?})),
            "inspect-3b1b-project" => {
                let (entry, source) = catalog.entry(y, p, text(&a[2]))?;
                let mut analysis = analyze(y, p, &entry, &source);
                if truth(&a[3]) {
                    self.describe_lesson(&mut analysis, &source)?;
                    self.emit("studio:3b1b-analysis", analysis.clone())
                }
                Ok(json!({"ok":true,"analysis":analysis}))
            }
            "import-3b1b" => {
                if !imports::trust("导入第三方 Python 工程？","预览会执行该项目中的 Python 代码。请先确认来源可信。公共源码将复制到新版项目库。"){return Ok(json!({"ok":false,"message":"已取消导入。"}))}
                self.clone_lesson(&catalog, &a[0])
            }
            _ => Err("没有这个项目库操作。".into()),
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lesson_catalog() -> Res<()> {
        let tmp = tempfile::tempdir()?;
        let cache = tmp.path().join("github/3b1b");
        let commit = "1".repeat(40);
        let source="class Close(EndScreen):\n    pass\nclass Circles(InteractiveScene):\n    def construct(self):\n        self.play(ShowCreation(Axes()))\nclass PartTwo(Circles):\n    def construct(self):\n        pic = ImageMobject('missing')\n";
        let key = "_2020/shapes/main.py";
        let tree = json!({"sha":commit,"tree":[{"path":"_2020","type":"tree"},{"path":"_2020/shapes","type":"tree"},{"path":key,"type":"blob","size":source.len()},{"path":"_2020/shapes/score.mp3","type":"blob","size":1},{"path":"_2020/shapes/../bad.py","type":"blob","size":30}]});
        save(&cache.join("index.json"), &tree)?;
        atomic(&cache.join(&commit).join(hash(key)), source.as_bytes())?;
        let c = Catalog::load(tmp.path())?;
        assert!(c.read("_2020/shapes/score.mp3").is_err());
        assert!(c.read("_2020/shapes/../bad.py").is_err());
        assert!(c.browse("https://example.org/3b1b/videos").is_err());
        assert!(c.entry("_2020", "shapes", "../bad.py").is_err());
        let catalog =
            c.browse("https://github.com/3b1b/videos/blob/master/_2020/shapes/main.py")?;
        assert_eq!(catalog["selectedEntry"], "main.py");
        let studio = Studio::new(
            tmp.path().into(),
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .unwrap()
                .join("runtime"),
            Arc::new(|_, _| {}),
        )?;
        let result = studio.clone_lesson(
            &c,
            &json!({"year":"_2020","project":"shapes","entry":"main.py"}),
        )?;
        assert_eq!(
            result["dependencies"]["missing"].as_array().unwrap().len(),
            1
        );
        let project = studio.checked_project(text(&result["name"]))?;
        assert!(blocked(&project, source, "PartTwo")?.is_some());
        assert!(blocked(&project, source, "Circles")?.is_none());
        let meta = load(&project.join(".studio/project.json"), V::Null)?;
        assert_eq!(meta["sceneOrder"], json!(["Circles", "PartTwo", "Close"]));
        assert_eq!(fs::read_to_string(project.join("scene.py"))?, source);
        let again = resolve(&project, true, None)?;
        assert_eq!(again["missing"], json!([]));
        assert!(blocked(&project, source, "PartTwo")?.is_none());
        Ok(())
    }
    #[test]
    #[ignore = "Public GitHub metadata and Python source only"]
    fn public_lesson() -> Res<()> {
        let tmp = tempfile::tempdir()?;
        let c = Catalog::load(tmp.path())?;
        let browse = c.browse("https://github.com/3b1b/videos/tree/master/_2023/clt")?;
        let (file, code) = c.entry("_2023", "clt", "main.py")?;
        let result = analyze("_2023", "clt", &file, &code);
        eprintln!(
            "snapshot={} years={} files={} entry={} summary={}",
            c.snapshot,
            browse["years"].as_array().unwrap().len(),
            browse["sourceFiles"].as_array().unwrap().len(),
            file,
            result["summary"]
        );
        assert!(!result["scenes"].as_array().unwrap().is_empty());
        Ok(())
    }
}
