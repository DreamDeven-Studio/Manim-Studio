use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use rfd::{FileDialog, MessageButtons, MessageDialog, MessageDialogResult};
use worker::{capture, Cancel};

pub fn trust(title: &str, detail: &str) -> bool {
    matches!(
        MessageDialog::new()
            .set_title(title)
            .set_description(detail)
            .set_level(rfd::MessageLevel::Warning)
            .set_buttons(MessageButtons::OkCancel)
            .show(),
        MessageDialogResult::Ok
    )
}
impl Studio {
    pub(super) fn import(&self, op: &str, x: &V) -> Res<V> {
        let dialog = FileDialog::new();
        let selection = match op {
            "import-library" => dialog
                .set_title("选择旧版 Manim Studio 的项目库目录")
                .set_directory(
                    PathBuf::from(
                        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
                            .unwrap_or_default(),
                    )
                    .join("Documents/Manim Studio Projects"),
                )
                .pick_folder(),
            "import-existing" => dialog
                .set_title("选择含有 scene.py 的工程文件夹")
                .set_directory(
                    PathBuf::from(
                        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
                            .unwrap_or_default(),
                    )
                    .join("Documents/Manim Studio Projects"),
                )
                .pick_folder(),
            "import-source" => dialog
                .set_title("选择可信任的 Manim 源文件")
                .add_filter("Python", &["py"])
                .pick_file(),
            "import-blender" => dialog
                .set_title("选择 Blender 渲染的 PNG 序列目录")
                .pick_folder(),
            "import-ggb" => dialog.add_filter("GeoGebra", &["ggb"]).pick_file(),
            _ => None,
        };
        let Some(path) = selection else {
            return Ok(json!({"ok":false,"canceled":true}));
        };
        if op == "import-library" {
            let _job = self.transport.lock().unwrap();
            if self.jobs.active("export") {
                return Err("请等待导出完成后再导入。".into());
            }
            let plan = self.plan_library(&path)?;
            if plan.copies.is_empty() {
                return Ok(
                    json!({"ok":true,"data":self.list()?,"imported":0,"skipped":plan.skipped}),
                );
            }
            let detail=format!("将复制 {} 个项目（约 {:.1} MiB），保留分组和归档，跳过 {} 个已导入项目。同名副本会另存。原件和回收站保持不变。打开副本时可能运行 Python，请只导入可信项目。",plan.copies.len(),plan.bytes as f64/1048576.,plan.skipped);
            if !trust("导入旧版项目库副本？", &detail) {
                return Ok(json!({"ok":false,"canceled":true}));
            }
            return self.commit_library(plan);
        }
        if op == "import-blender" {
            return self.blender(&path, x);
        }
        if op == "import-ggb" {
            return self.ggb(&path, text(x));
        }
        if !trust("确认来源可信？","将复制为独立工程，不会更改原件。预览和导出会在本机执行 Python，脚本可以读取文件和访问网络。请只导入已检查的工程。"){return Ok(json!({"ok":false,"canceled":true}))}
        let _guard = self.write.lock().unwrap();
        let n = if op == "import-existing" {
            self.import_project(
                &path,
                &path.file_name().unwrap_or_default().to_string_lossy(),
            )?
        } else {
            if path.metadata()?.len() > 2 << 20 {
                return Err("请选择小于 2 MiB 的源文件。".into());
            }
            let code = fs::read_to_string(&path)?;
            if projects::scenes(&code).is_empty() {
                return Err("缺少场景类。".into());
            }
            let n = self.unique(&path.file_stem().unwrap_or_default().to_string_lossy())?;
            let stage = tempfile::Builder::new()
                .prefix(".import-")
                .tempdir_in(&self.root)?;
            atomic(&stage.path().join("scene.py"), code.as_bytes())?;
            fs::rename(stage.path(), self.root.join(&n))?;
            n
        };
        Ok(json!({"ok":true,"name":n,"data":self.list()?}))
    }
    pub(super) fn blender(&self, folder: &Path, data: &V) -> Res<V> {
        let project = self.project()?;
        if data["projectName"] != self.active() || !(1.0..=240.0).contains(&num(&data["fps"])) {
            return Err("请核对工程名与帧率。".into());
        }
        if ce::source_is_ce(text(&data["source"])) {
            return Err("此工具只适用于 ManimGL 工程。".into());
        }
        let old = fs::read(project.join("scene.py"))?;
        fs::create_dir_all(project.join(".studio"))?;
        let stage = tempfile::tempdir_in(project.join(".studio"))?;
        let frames = stage.path().join("asset/frames");
        fs::create_dir_all(&frames)?;
        let uid = &Uuid::new_v4().simple().to_string()[..16];
        save(
            &stage.path().join("request.json"),
            &json!({"scene":data["scene"],"fps":data["fps"],"id":uid}),
        )?;
        atomic(
            &stage.path().join("source.py"),
            text(&data["source"]).as_bytes(),
        )?;
        fs::copy(
            self.runtime.join("blender_clip.py"),
            stage.path().join("asset/player.py"),
        )?;
        for entry in fs::read_dir(folder)? {
            let e = entry?;
            let file = e.path();
            if e.file_type()?.is_file()
                && file
                    .extension()
                    .is_some_and(|s| s.eq_ignore_ascii_case("png"))
            {
                let dest = frames.join(e.file_name()).with_extension("png");
                if dest.exists() {
                    return Err("序列中有同名帧。".into());
                }
                if fs2::available_space(&project)? < (4 << 30) + e.metadata()?.len() {
                    return Err("可用空间不足。".into());
                }
                fs::copy(file, dest)?;
            }
        }
        let mut cmd = self.command(&project, "blender_import.py", "blender")?;
        let mut result: V = serde_json::from_str(
            capture(cmd.arg(stage.path()), vec![], &Cancel::default(), 120)?.trim(),
        )?;
        if result["ok"] != true {
            return Ok(result);
        }
        let _guard = self.write.lock().unwrap();
        if self.project()? != project || fs::read(project.join("scene.py"))? != old {
            return Err("工程已发生变化，请重新导入。".into());
        }
        let dest = project.join(".studio/assets/blender").join(uid);
        fs::create_dir_all(dest.parent().unwrap())?;
        fs::rename(stage.path().join("asset"), &dest)?;
        if let Err(e) = self.write_scene(&project, text(&result["content"])) {
            fs::rename(dest, stage.path().join("asset"))?;
            return Err(e);
        }
        result["message"] = json!(format!("已导入 {} 张 PNG 帧。", result["frameCount"]));
        Ok(result)
    }
    pub(super) fn ggb(&self, path: &Path, scene: &str) -> Res<V> {
        let project = self.project()?;
        let old = fs::read_to_string(project.join("scene.py"))?;
        if ce::source_is_ce(&old) {
            return Err("此工具只适用于 ManimGL 工程。".into());
        }
        let uid = format!("import_{}", &Uuid::new_v4().simple().to_string()[..12]);
        let prefix = format!("ggb_{uid}");
        let folder = project.join(".studio/ggb").join(&uid);
        let manifest = folder.join("construction.json");
        let mut parse = self.command(&project, "ggb_importer.py", "ggb")?;
        let parsed = capture(parse.arg(path).arg(&folder), vec![], &Cancel::default(), 45)?;
        let summary: V =
            serde_json::from_str(parsed.lines().last().ok_or("无法解析 GeoGebra 文件。")?)?;
        if summary["conversionReport"]["canConvert"] == false {
            return Ok(
                json!({"ok":false,"message":"文件包含尚未支持的对象，已保留检查记录和当前场景。","summary":summary,"importId":uid}),
            );
        }
        let mut validate = self.command(&folder, "ggb_validate.py", "ggb")?;
        let checked = capture(validate.arg(&manifest), vec![], &Cancel::default(), 45)?;
        let response: V = serde_json::from_str(
            checked
                .lines()
                .find_map(|s| s.strip_prefix("GGB_VALIDATION:"))
                .ok_or("转换后检查未完成。")?,
        )?;
        if !truth(&response["ok"]) {
            return Err("GeoGebra 对象未通过画面检查。".into());
        }
        let data = load(&manifest, V::Null)?;
        let source = STANDARD.encode(path.file_name().unwrap_or_default().as_encoded_bytes());
        let mut block=format!("# studio-ggb-import:start id={uid} source64={source} group={prefix}_group\n{prefix}_construction = load_ggb(self, '.studio/ggb/{uid}/construction.json', prefix='{prefix}')\n");
        let mut members = vec![];
        for (i, obj) in data["elements"]
            .as_array()
            .ok_or("缺少几何对象。")?
            .iter()
            .enumerate()
        {
            let label = text(&obj["label"]);
            let var = format!("{prefix}_object_{}", i + 1);
            let kind = text(&obj["type"])
                .chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .collect::<String>();
            let visible = if obj["raw"]["children"]["show"][0]["attrs"]["object"] == "false" {
                0
            } else {
                1
            };
            block+=&format!("{var} = GGBObject({prefix}_construction, {}, visible_override=None)\n# studio-ggb-object:id={var} label64={} type={kind} group={prefix}_group visible={visible}\n",json!(label),STANDARD.encode(label));
            members.push(var)
        }
        block+=&format!("{prefix}_group = {prefix}_construction.group\n{prefix}_group.ggb_import_group = True\n# studio-annotation:id={prefix}_group type=connect plane=xy parent=none points={} style=ggb\nself.play(FadeIn({prefix}_group), run_time=1.0)  # studio-annotation-entry:{prefix}_group\n# studio-ggb-import:end id={uid}",members.join(","));
        let next = self.helper(
            "insert_ggb.py",
            &json!({"source":old,"scene":scene,"block":block}),
        )?;
        if next["ok"] != true {
            return Ok(next);
        }
        let _guard = self.write.lock().unwrap();
        if self.project()? != project || fs::read_to_string(project.join("scene.py"))? != old {
            return Err("工程已变更，已保留转换结果。".into());
        }
        let mut out = self.write_scene(&project, text(&next["content"]))?;
        merge(
            &mut out,
            &json!({"summary":summary,"importId":uid,"message":format!("已转换 {} 个几何对象。",members.len())}),
        );
        Ok(out)
    }
}
