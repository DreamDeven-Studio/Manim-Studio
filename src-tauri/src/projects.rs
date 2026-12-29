use super::*;
const STARTERS: [(&str, &str); 8] = [
    ("分形星云", "fractal"),
    ("积木运镜", "camera"),
    ("双缝干涉", "slits"),
    ("粒子星球", "finale"),
    ("Welcome", "light"),
    ("圆与正弦", "sine"),
    ("李萨如曲线", "orbit"),
    ("三维三叶结", "knot"),
];
const BLANK:&str="from manimlib import *\n\n\nclass MainScene(InteractiveScene):\n    def construct(self):\n        self.camera.background_rgba[:] = [34/255, 34/255, 34/255, 1]\n        pass\n";
const META: &str = ".studio/project.json";
pub(super) use crate::library::scene_names as scenes;
fn metadata(path: &Path) -> Res<V> {
    load(&path.join(META), json!({}))
}
fn time() -> String {
    stamp(SystemTime::now())
}
fn edit(p: &Path, patch: V) -> Res<()> {
    let mut meta = metadata(p)?;
    merge(&mut meta, &patch);
    save(&p.join(META), &meta)
}
pub(super) fn dirs(p: &Path) -> Res<Vec<String>> {
    let mut result = vec![];
    for e in fs::read_dir(p)? {
        let e = e?;
        if e.file_type()?.is_dir() {
            if let Ok(n) = e.file_name().into_string() {
                if !n.starts_with('.') {
                    result.push(n)
                }
            }
        }
    }
    result.sort();
    Ok(result)
}
pub(super) fn move_group(
    from: &Path,
    to: &Path,
    names: &[String],
    finish: impl FnOnce() -> Res<()>,
) -> Res<()> {
    for n in names {
        name(n)?;
        if from.join(n).is_symlink()
            || !from.join(n).is_dir()
            || to.join(n).try_exists()?
            || to.join(n).is_symlink()
        {
            return Err("项目缺失或有同名项目，已保留原文件。".into());
        }
    }
    let mut done = vec![];
    let result = (|| {
        for n in names {
            fs::rename(from.join(n), to.join(n))?;
            done.push(n)
        }
        finish()
    })();
    if result.is_err() {
        for n in done.into_iter().rev() {
            fs::rename(to.join(n), from.join(n))?;
        }
    }
    result
}
impl Studio {
    pub(super) fn seed(&self) -> Res<()> {
        let receipt = self.root.join(".initial-projects");
        if !receipt.exists() {
            let removed = dirs(&self.root.join(".trash"))?;
            for (n, k) in STARTERS {
                if !self.root.join(n).exists()
                    && !removed
                        .iter()
                        .any(|id| id.split_once('-').is_some_and(|(_, old)| old == n))
                {
                    self.create(n, k)?;
                }
            }
            atomic(&receipt, b"initialized\n")?;
        }
        Ok(())
    }
    pub(super) fn unique(&self, n: &str) -> Res<String> {
        let base = name(n)?;
        let mut out = base.to_owned();
        for i in 2.. {
            if !self.root.join(&out).try_exists()? && !self.root.join(&out).is_symlink() {
                break;
            }
            out = format!("{base} {i}");
        }
        name(&out)?;
        Ok(out)
    }
    pub(super) fn create(&self, n: &str, k: &str) -> Res<String> {
        let n = self.unique(if n.trim().is_empty() {
            "未命名项目"
        } else {
            n
        })?;
        let stage = tempfile::Builder::new()
            .prefix(".new-")
            .tempdir_in(&self.root)?;
        let p = stage.path();
        let mut code = BLANK.to_owned();
        if !matches!(k, "" | "blank") {
            let file = if matches!(k, "orbit11" | "orbit54") {
                "orbit"
            } else {
                k
            };
            if file != "area" && !STARTERS.iter().any(|(_, key)| *key == file) {
                return Err("找不到所选模板。".into());
            }
            code = fs::read_to_string(self.runtime.join(format!("starters/{file}.py")))?;
            if file != k {
                let (a, b) = if k == "orbit11" { (1, 1) } else { (5, 4) };
                code = code
                    .replace(
                        "horizontal = ValueTracker(3)",
                        &format!("horizontal = ValueTracker({a})"),
                    )
                    .replace(
                        "vertical = ValueTracker(2)",
                        &format!("vertical = ValueTracker({b})"),
                    );
            }
            let image = self.runtime.join(format!("starters/{k}.png"));
            if image.is_file() {
                fs::create_dir_all(p.join(".studio-preview"))?;
                fs::copy(image, p.join(".studio-preview/project-cover.png"))?;
                save(
                    &p.join(".studio-preview/cover-status.json"),
                    &json!({"signature":hash(&code),"at":time()}),
                )?;
            }
        }
        atomic(&p.join("scene.py"), code.as_bytes())?;
        edit(p, json!({"createdAt":time(),"archived":false,"starter":k}))?;
        fs::rename(p, self.root.join(&n))?;
        Ok(n)
    }
    pub(super) fn index(&self) -> Res<V> {
        let mut index = load(
            &self.root.join(".studio-folders.json"),
            json!({"version":1,"folders":[],"settings":{}}),
        )?;
        if !index["folders"].is_array() {
            return Err("文件夹索引格式无效，已保留原文件。".into());
        }
        if !index["settings"].is_object() {
            index["settings"] = json!({})
        }
        Ok(index)
    }
    pub(super) fn poster(&self, p: &Path) -> Option<String> {
        self.media
            .file(&p.join(".studio-preview/last-frame.jpg"), "image/jpeg")
            .ok()
            .or_else(|| {
                self.media
                    .file(&p.join(".studio-preview/last-frame.png"), "image/png")
                    .ok()
            })
    }
    // Earlier releases saved absolute paths. Resolve the in-project suffix on
    // read so renamed, restored and imported copies always open their own file.
    pub(super) fn exports(&self, p: &Path) -> Res<V> {
        let mut data = self.export_index(p, false)?;
        let exports = p.join(".studio-exports");
        for item in data.as_array_mut().ok_or("导出索引格式无效。")? {
            let Some(path) = item["file"].as_str() else {
                continue;
            };
            let unified = path.replace('\\', "/");
            let suffix = unified.rsplit_once(".studio-exports/").map(|v| v.1);
            let local = suffix
                .filter(|s| s.split('/').all(|part| segment(part, 255).is_ok()))
                .map(|s| exports.join(s));
            if let Some(file) = local.filter(|p| p.exists() && !p.is_symlink()) {
                item["file"] = json!(file);
            } else {
                item["file"] = V::Null;
                if item["status"] == "completed" {
                    item["status"] = json!("failed");
                    item["error"] = json!("当前工程中找不到对应成片。");
                }
            }
        }
        Ok(data)
    }
    pub(super) fn list(&self) -> Res<V> {
        let mut index = self.index()?;
        let folders = index["folders"].as_array_mut().unwrap();
        let mut projects = Vec::new();
        for n in dirs(&self.root)? {
            let Ok(p) = self.checked_project(&n) else {
                continue;
            };
            let meta = metadata(&p).unwrap_or_default();
            let stat = fs::metadata(p.join("scene.py"))?;
            let created = stat.created().or_else(|_| stat.modified())?;
            let cover = self
                .media
                .file(&p.join(".studio-preview/project-cover.png"), "image/png")
                .ok();
            let thumb = if meta["starter"]
                .as_str()
                .is_some_and(|v| v != "blank" && !v.is_empty())
                && load(&p.join(".studio-preview/cover-status.json"), V::Null)
                    .ok()
                    .is_some_and(|status| {
                        fs::read(p.join("scene.py"))
                            .is_ok_and(|data| hash(data) == status["signature"])
                    }) {
                cover.or_else(|| self.poster(&p))
            } else {
                self.poster(&p).or(cover)
            };
            if meta["folder"].is_string() && !folders.contains(&meta["folder"]) {
                folders.push(meta["folder"].clone())
            }
            projects.push(json!({"name":n,"displayName":meta["displayName"].as_str().unwrap_or(&n),"archived":truth(&meta["archived"]),
                "order":meta["order"].as_u64().unwrap_or(9999),"pinned":truth(&meta["pinned"]),"pinnedAt":meta["pinnedAt"].as_i64().unwrap_or(0),
                "folder":meta["folder"],"createdAt":meta["createdAt"].as_str().map(String::from).unwrap_or_else(||stamp(created)),
                "updatedAt":stamp(stat.modified()?),"thumbnail":thumb,"thumbnailError":null}));
        }
        projects.sort_by_key(|v| {
            std::cmp::Reverse((truth(&v["pinned"]), text(&v["updatedAt"]).to_owned()))
        });
        let bin = self.root.join(".trash");
        let mut trash = vec![];
        for id in dirs(&bin)?.into_iter().rev() {
            let saved = load(&bin.join(&id).join(".folder-trash.json"), V::Null)?;
            if saved.is_object() {
                trash.push(json!({"id":id,"kind":"folder","name":saved["name"],"count":saved["names"].as_array().map(Vec::len)}));
            } else {
                trash.push(json!({"id":id,"name":id.split_once('-').map_or(id.as_str(),|(_,n)|n)}))
            }
        }
        Ok(
            json!({"projects":projects,"trash":trash,"folders":index["folders"],"folderSettings":index["settings"]}),
        )
    }
    fn activate(&self, n: &str) -> Res<()> {
        self.update(json!({"lastProject":n}))?;
        *self.active.write().unwrap() = n.into();
        Ok(())
    }
    pub(super) fn snapshot(&self) -> Res<V> {
        let p = self.project()?;
        let content = fs::read_to_string(p.join("scene.py"))?;
        let meta = metadata(&p)?;
        let mut order = scenes(&content);
        if let Some(scene_order) = meta["sceneOrder"].as_array() {
            order.sort_by_key(|n| {
                scene_order
                    .iter()
                    .position(|s| s == n)
                    .unwrap_or(usize::MAX)
            });
        }
        let default = [&meta["defaultScene"], &meta["source"]["entryScene"]]
            .into_iter()
            .filter_map(V::as_str)
            .find(|s| order.iter().any(|n| n == s))
            .or_else(|| order.first().map(String::as_str))
            .unwrap_or("MainScene");
        Ok(
            json!({"ok":true,"config":self.config(),"content":content,"scenes":order,"defaultScene":default,"sceneAnalysis":meta["sceneAnalysis"],
            "starter":meta["starter"],"storageIssue":self.storage_issue(),"lightRendering":self.light.load(std::sync::atomic::Ordering::Relaxed),
            "exports":self.exports(&p)?,"lastFrame":self.poster(&p)}),
        )
    }
    pub(super) fn write_scene(&self, p: &Path, s: &str) -> Res<V> {
        let f = p.join("scene.py");
        let old = fs::read_to_string(&f)?;
        if old != s {
            let history = p.join(".history");
            atomic(
                &history.join(format!(
                    "{}-{}.py",
                    Utc::now().timestamp_micros(),
                    Uuid::new_v4()
                )),
                old.as_bytes(),
            )?;
            atomic(&f, s.as_bytes())?;
        }
        Ok(json!({"ok":true,"scenes":scenes(s),"content":s,"message":"已保存"}))
    }
    fn undo(&self) -> Res<V> {
        let p = self.project()?;
        let f = p.join("scene.py");
        let current = fs::read_to_string(&f)?;
        let mut history = fs::read_dir(p.join(".history"))
            .map_err(|_| "没有可撤销的记录。")?
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|e| e == "py") && !p.is_symlink())
            .collect::<Vec<_>>();
        history.sort();
        for file in history.into_iter().rev() {
            let s = fs::read_to_string(&file)?;
            if s != current {
                atomic(
                    &p.join(".history")
                        .join(format!("redo-{}.bak", Uuid::new_v4())),
                    current.as_bytes(),
                )?;
                atomic(&f, s.as_bytes())?;
                fs::rename(&file, file.with_extension("undone"))?;
                return Ok(json!({"ok":true,"content":s,"scenes":scenes(&s),"message":"已撤销"}));
            }
        }
        Err("没有可撤销的记录。".into())
    }
    fn folder_members(&self, n: &str) -> Res<Vec<String>> {
        let mut names = vec![];
        for item in dirs(&self.root)? {
            if let Ok(p) = self.checked_project(&item) {
                if metadata(&p)?["folder"] == n {
                    names.push(item)
                }
            }
        }
        Ok(names)
    }
    fn folders(&self, cmd: &str, n: &str, v: &V) -> Res<V> {
        let mut ix = self.index()?;
        let file = self.root.join(".studio-folders.json");
        let bin = self.root.join(".trash");
        let mut out = json!({"name":n});
        let mut folders = ix["folders"].as_array().unwrap().clone();
        match cmd {
            "create-project-folder" | "update-project-folder" => {
                if !folders.iter().any(|x| x == n) {
                    folders.push(json!(n))
                }
                let f = &mut ix["settings"][n];
                if !f.is_object() {
                    *f = json!({})
                }
                if let Some(b) = v["pinned"].as_bool() {
                    f["pinned"] = json!(b);
                    f["pinnedAt"] = json!(if b { now() } else { 0 })
                }
                if v["archived"].is_boolean() {
                    f["archived"] = v["archived"].clone()
                }
            }
            "rename-project-folder" => {
                let to = name(text(v))?;
                if to == n {
                    return Ok(out);
                }
                if folders.iter().any(|x| x == to) || !self.folder_members(to)?.is_empty() {
                    return Err("已存在同名文件夹。".into());
                }
                let members = self.folder_members(n)?;
                if members.is_empty() && !folders.iter().any(|x| x == n) {
                    return Err("找不到文件夹。".into());
                }
                folders.retain(|x| x != n);
                folders.push(json!(to));
                ix["folders"] = json!(folders);
                let settings = ix["settings"].as_object_mut().unwrap();
                let old = settings.remove(n).unwrap_or(json!({}));
                settings.insert(to.into(), old);
                let mut undo = Vec::new();
                let result: Res<()> = (|| {
                    for member in members {
                        let p = self.checked_project(&member)?;
                        undo.push((p.join(META), metadata(&p)?));
                        edit(&p, json!({"folder":to}))?;
                    }
                    save(&file, &ix)
                })();
                if let Err(e) = result {
                    for (p, m) in undo {
                        save(&p, &m)?
                    }
                    return Err(e);
                }
                return Ok(json!({"name":to}));
            }
            "set-project-folder" => {
                let p = self.checked_project(n)?;
                let folder = text(v);
                if !folder.is_empty() && !folders.iter().any(|x| x == folder) {
                    folders.push(json!(name(folder)?))
                }
                ix["folders"] = json!(folders);
                save(&file, &ix)?;
                edit(
                    &p,
                    json!({"folder":if folder.is_empty(){V::Null}else{json!(folder)}}),
                )?;
                return Ok(out);
            }
            "trash-project-folder" => {
                let names = self.folder_members(n)?;
                if names.is_empty() && !folders.iter().any(|x| x == n) {
                    return Err("找不到文件夹。".into());
                }
                let id = format!("{}-{}", now(), Uuid::new_v4().simple());
                let target = bin.join(&id);
                let stage = tempfile::Builder::new()
                    .prefix(".trash-")
                    .tempdir_in(&bin)?;
                let projects = stage.path().join("projects");
                fs::create_dir(&projects)?;
                let settings = ix["settings"]
                    .as_object_mut()
                    .unwrap()
                    .remove(n)
                    .unwrap_or(json!({}));
                save(
                    &stage.path().join(".folder-trash.json"),
                    &json!({"name":n,"names":names,"settings":settings}),
                )?;
                folders.retain(|x| x != n);
                ix["folders"] = json!(folders);
                // Move the empty staging directory first. A failed rollback must never
                // cause an RAII tempdir to delete any project.
                fs::rename(stage.path(), &target)?;
                let dest = target.join("projects");
                if let Err(e) = move_group(&self.root, &dest, &names, || save(&file, &ix)) {
                    if dirs(&dest)?.is_empty() {
                        fs::remove_dir_all(&target)?
                    }
                    return Err(e);
                }
                if names.contains(&self.active()) {
                    self.activate("")?
                }
                out["id"] = json!(id);
                return Ok(out);
            }
            "restore-project" => {
                let p = bin.join(n);
                let m = load(&p.join(".folder-trash.json"), V::Null)?;
                let f = name(text(&m["name"]))?;
                if folders.iter().any(|x| x == f) || !self.folder_members(f)?.is_empty() {
                    return Err("存在同名文件夹，请重命名后再恢复。".into());
                }
                let names: Vec<String> = serde_json::from_value(m["names"].clone())?;
                folders.push(json!(f));
                ix["folders"] = json!(folders);
                ix["settings"][f] = m["settings"].clone();
                move_group(&p.join("projects"), &self.root, &names, || save(&file, &ix))?;
                fs::remove_dir(p.join("projects"))?;
                fs::remove_file(p.join(".folder-trash.json"))?;
                fs::remove_dir(p)?;
                return Ok(json!({"name":f}));
            }
            _ => return Err("无法识别的文件夹操作。".into()),
        }
        ix["folders"] = json!(folders);
        save(&file, &ix)?;
        Ok(out)
    }
    pub(super) fn import_project(&self, from: &Path, preferred: &str) -> Res<String> {
        if !from.join("scene.py").is_file() || from.is_symlink() {
            return Err("请选择包含 scene.py 的工程。".into());
        }
        if self.root.canonicalize()?.starts_with(from.canonicalize()?) {
            return Err("不能将项目库导入自身。".into());
        }
        let to = self.unique(preferred)?;
        let stage = tempfile::Builder::new()
            .prefix(".import-")
            .tempdir_in(&self.root)?;
        self.stage_copy(from, stage.path(), &to)?;
        edit(
            stage.path(),
            json!({"displayName":to,"createdAt":time(),"archived":false,"pinned":false,"order":9999}),
        )?;
        fs::rename(stage.path(), self.root.join(&to))?;
        Ok(to)
    }
    pub(super) fn stage_copy(&self, from: &Path, dest: &Path, to: &str) -> Res<()> {
        copy_tree(from, dest, COPY_EXCLUSIONS)?;
        if dest.join(".studio/exports.json").is_file() {
            let _ = self.export_index(dest, true)?;
            let mut history = self.exports(dest)?;
            for item in history.as_array_mut().unwrap() {
                if let Some(leaf) = item["file"]
                    .as_str()
                    .and_then(|s| Path::new(s).strip_prefix(dest).ok())
                {
                    item["file"] = json!(self.root.join(to).join(leaf));
                }
            }
            save(&dest.join(".studio/exports.json"), &history)?;
        }
        Ok(())
    }
    pub(super) fn library(&self, cmd: &str, a: &V) -> Res<V> {
        let _lock = self.write.lock().unwrap();
        let first = text(&a[0]);
        let bin = self.root.join(".trash");
        let mut result = json!({"ok":true});
        match cmd {
            "list-projects" => return self.list(),
            "read-scene" => {
                return Ok(json!(fs::read_to_string(self.project()?.join("scene.py"))?))
            }
            "save-scene" => {
                return self.write_scene(&self.project()?, a[0].as_str().ok_or("源码缺失。")?)
            }
            "undo-scene" => return self.undo(),
            "create-project" => result["name"] = json!(self.create(first, text(&a[1]))?),
            "duplicate-project" => {
                result["name"] =
                    json!(self
                        .import_project(&self.checked_project(first)?, &format!("{first} 副本"))?)
            }
            "rename-project" => {
                let from = self.checked_project(first)?;
                let to = name(text(&a[1]))?;
                let dest = self.root.join(to);
                if from != dest {
                    if dest.try_exists()? || dest.is_symlink() {
                        return Err("已经存在同名项目。".into());
                    }
                    fs::rename(&from, &dest)?;
                    if let Err(e) = edit(&dest, json!({"displayName":to})) {
                        fs::rename(dest, from)?;
                        return Err(e);
                    }
                    if self.active() == first {
                        self.activate(to)?;
                    }
                }
                result["name"] = json!(to);
            }
            "select-project" => {
                self.checked_project(first)?;
                self.activate(first)?;
                return self.snapshot();
            }
            "archive-project" => edit(
                &self.checked_project(first)?,
                json!({"archived":truth(&a[1])}),
            )?,
            "pin-project" => edit(
                &self.checked_project(first)?,
                json!({"pinned":truth(&a[1]),"pinnedAt":if truth(&a[1]){now()}else{0}}),
            )?,
            "trash-project" => {
                let p = self.checked_project(first)?;
                let id = format!("{}-{}", now(), first);
                if bin.join(&id).exists() {
                    return Err("请稍后重试。".into());
                }
                fs::rename(p, bin.join(&id))?;
                if self.active() == first {
                    self.activate("")?;
                }
                result["id"] = json!(id)
            }
            "restore-project" => {
                let from = bin.join(segment(first, 255)?);
                if !from.is_dir() || from.is_symlink() {
                    return Err("找不到回收站条目。".into());
                }
                if from.join(".folder-trash.json").exists() {
                    merge(&mut result, &self.folders(cmd, first, &V::Null)?)
                } else {
                    let to = self.unique(first.split_once('-').ok_or("条目无效。")?.1)?;
                    fs::rename(&from, self.root.join(&to))?;
                    edit(&self.root.join(&to), json!({"displayName":to}))?;
                    result["name"] = json!(to);
                }
            }
            _ if cmd.ends_with("-folder") => {
                merge(&mut result, &self.folders(cmd, name(first)?, &a[1])?)
            }
            _ => return Err("未知项目操作。".into()),
        }
        result["data"] = self.list()?;
        Ok(result)
    }
}
