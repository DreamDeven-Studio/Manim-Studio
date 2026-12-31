//! Import a trusted local library without changing the source directory.
//! Preserve project metadata. A receipt for the original folder prevents a
//! repeated batch from overwriting edits or making duplicate active copies.
use super::*;
use std::collections::BTreeSet;

pub(super) struct Copy {
    source: PathBuf,
    key: String,
    snapshot: String,
}
pub(super) struct Plan {
    pub copies: Vec<Copy>,
    pub skipped: usize,
    pub bytes: u64,
    folder_index: V,
}

pub(super) fn copy_file(from: &Path, to: &Path) -> Res<()> {
    // APFS clones have independent directory entries, unlike hard links.
    // Fall back for volumes without copy-on-write support.
    if to.try_exists()? || to.is_symlink() {
        return Err("目标文件已存在，复制已停止。".into());
    }
    #[cfg(target_os = "macos")]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let src = CString::new(from.as_os_str().as_bytes())?;
        let dst = CString::new(to.as_os_str().as_bytes())?;
        // CLONE_NOFOLLOW from sys/clonefile.h.
        const CLONE_NOFOLLOW: u32 = 0x0001;
        // SAFETY: Both paths are NUL-terminated and live through the system call.
        if unsafe { libc::clonefile(src.as_ptr(), dst.as_ptr(), CLONE_NOFOLLOW) } == 0 {
            if to.is_symlink() {
                return Err("已跳过符号链接。".into());
            }
            return Ok(());
        }
    }
    let size = from.metadata()?.len();
    let parent = to.parent().ok_or("目标路径无效。")?;
    if fs2::available_space(parent)?.saturating_sub(size) < 512 << 20 {
        return Err("可用空间不足，无法继续复制工程。".into());
    }
    fs::copy(from, to)?;
    Ok(())
}

fn snapshot(root: &Path) -> Res<(String, u64)> {
    fn walk(path: &Path, h: &mut Sha256, depth: u32, count: &mut usize) -> Res<u64> {
        if depth > 64 || path.is_symlink() {
            return Err("导入目录过深或含符号链接。".into());
        }
        let mut items = fs::read_dir(path)?.collect::<std::io::Result<Vec<_>>>()?;
        items.sort_by_key(|item| item.file_name());
        let mut total = 0u64;
        for item in items {
            if skip_item(path, &item.file_name(), COPY_EXCLUSIONS) {
                continue;
            }
            *count += 1;
            if *count > 200_000 {
                return Err("单个工程的文件太多。".into());
            }
            let kind = item.file_type()?;
            let p = item.path();
            h.update(item.file_name().as_encoded_bytes());
            if kind.is_file() {
                let meta = item.metadata()?;
                total = total.saturating_add(meta.len());
                h.update(format!("{}:{:?}", meta.len(), meta.modified()?));
            } else if kind.is_dir() {
                total = total.saturating_add(walk(&p, h, depth + 1, count)?)
            } else {
                return Err("导入工程中存在特殊文件或符号链接。".into());
            }
        }
        h.update([0]);
        Ok(total)
    }
    let mut h = Sha256::new();
    let total = walk(root, &mut h, 0, &mut 0)?;
    Ok((format!("{:x}", h.finalize()), total))
}

fn choose_name(root: &Path, stage: &Path, preferred: &str) -> Res<String> {
    let mut result = name(preferred)?.to_string();
    for index in 2.. {
        if !root.join(&result).try_exists()?
            && !root.join(&result).is_symlink()
            && !stage.join(&result).try_exists()?
        {
            break;
        }
        let suffix = format!(" {index}");
        let mut shortened = preferred.trim().to_string();
        while shortened.len() + suffix.len() > 235 {
            shortened.pop();
        }
        result = format!("{shortened}{suffix}");
    }
    Ok(result)
}

impl Studio {
    pub(super) fn plan_library(&self, base: &Path) -> Res<Plan> {
        if base.is_symlink() {
            return Err("请选择实际项目库目录。".into());
        }
        let base = base.canonicalize()?;
        let root = self.root.canonicalize()?;
        if root.starts_with(&base) || base.starts_with(&root) {
            return Err("项目库不能导入自身或其上级目录。".into());
        }
        let mut known = BTreeSet::new();
        for n in projects::dirs(&self.root)? {
            let Ok(p) = self.checked_project(&n) else {
                continue;
            };
            let id = p.join(".studio/import-source.id");
            if id.is_file() && !id.is_symlink() && id.metadata()?.len() == 64 {
                known.insert(fs::read_to_string(id)?);
            }
        }
        let mut copies = Vec::new();
        let mut bytes = 0u64;
        let mut skipped = 0;
        for n in projects::dirs(&base)? {
            let source = base.join(&n);
            if !source.join("scene.py").is_file() {
                continue;
            }
            name(&n)?;
            let key = hash(source.as_os_str().as_encoded_bytes());
            if known.contains(&key) {
                skipped += 1;
                continue;
            }
            let (snapshot, size) = snapshot(&source)?;
            let meta = load(&source.join(".studio/project.json"), json!({}))?;
            if !meta.is_object() {
                return Err(format!("工程 {n} 的元数据无法读取。").into());
            }
            bytes = bytes.saturating_add(size);
            copies.push(Copy {
                source,
                key,
                snapshot,
            });
        }
        if copies.is_empty() && skipped == 0 {
            return Err("此目录没有包含 scene.py 的项目子目录。".into());
        }
        let index = base.join(".studio-folders.json");
        if index.is_symlink() {
            return Err("项目库索引不可为符号链接。".into());
        }
        let folder_index = load(&index, json!({}))?;
        Ok(Plan {
            copies,
            bytes,
            skipped,
            folder_index,
        })
    }

    pub(super) fn commit_library(&self, plan: Plan) -> Res<V> {
        let _guard = self.write.lock().unwrap();
        let stage = tempfile::Builder::new()
            .prefix(".library-import-")
            .tempdir_in(&self.root)?;
        let mut imported = Vec::new();
        for job in &plan.copies {
            let preferred = job
                .source
                .file_name()
                .and_then(|v| v.to_str())
                .ok_or("缺少项目名。")?;
            let to = choose_name(&self.root, stage.path(), preferred)?;
            let dest = stage.path().join(&to);
            self.stage_copy(&job.source, &dest, &to)?;
            if snapshot(&job.source)?.0 != job.snapshot {
                return Err(
                    format!("项目 {preferred} 在复制期间有变化。请先保存原项目再导入。").into(),
                );
            }
            let path = dest.join(".studio/project.json");
            let mut meta = load(&path, json!({}))?;
            if preferred != to {
                let old = meta["displayName"].as_str().unwrap_or(preferred);
                meta["displayName"] = json!(format!(
                    "{}{}",
                    old,
                    &to[to.rfind(' ').unwrap_or(to.len())..]
                ));
            }
            save(&path, &meta)?;
            atomic(&dest.join(".studio/import-source.id"), job.key.as_bytes())?;
            imported.push(to);
        }
        let mut index = self.index()?;
        for folder in plan.folder_index["folders"]
            .as_array()
            .into_iter()
            .flatten()
        {
            let title = name(text(folder))?;
            if index["folders"]
                .as_array()
                .is_some_and(|list| list.contains(folder))
            {
                continue;
            }
            index["folders"]
                .as_array_mut()
                .unwrap()
                .push(folder.clone());
            if plan.folder_index["settings"][title].is_object() {
                index["settings"][title] = plan.folder_index["settings"][title].clone();
            }
        }
        projects::move_group(stage.path(), &self.root, &imported, || {
            save(&self.root.join(".studio-folders.json"), &index)
        })?;
        Ok(json!({"ok":true,"imported":imported.len(),"skipped":plan.skipped,"data":self.list()?}))
    }
}
