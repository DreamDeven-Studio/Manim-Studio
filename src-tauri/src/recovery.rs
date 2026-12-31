//! Crash recovery runs before the studio accepts work. The application has
//! already taken its exclusive session lock. Only scratch directories created
//! by this host qualify, never the user's files or completed output.
use super::*;
use std::time::{Duration, Instant};

const MARKER: &str = ".studio-temporary-job";
const SIGNATURE: &[u8] = b"Manim Studio Rust temporary render v1\n";
const EXPIRE: Duration = Duration::from_secs(48 * 3600);

pub(super) fn scratch(root: &Path) -> Res<tempfile::TempDir> {
    if root.is_symlink() {
        return Err("临时目录不可指向其他位置。".into());
    }
    fs::create_dir_all(root)?;
    let job = tempfile::Builder::new().prefix("job-").tempdir_in(root)?;
    atomic(&job.path().join(MARKER), SIGNATURE)?;
    Ok(job)
}

fn disposable(p: &Path, depth: u32, remaining: &mut usize, deadline: Instant) -> bool {
    if depth > 16 || p.is_symlink() || Instant::now() > deadline {
        return false;
    }
    let Ok(dir) = fs::read_dir(p) else {
        return false;
    };
    for entry in dir {
        if *remaining == 0 || Instant::now() > deadline {
            return false;
        }
        *remaining -= 1;
        let Ok(entry) = entry else { return false };
        let Ok(kind) = entry.file_type() else {
            return false;
        };
        if kind.is_dir() {
            if !disposable(&entry.path(), depth + 1, remaining, deadline) {
                return false;
            }
        } else if !kind.is_file() {
            return false;
        }
    }
    true
}

fn prune(root: &Path, deadline: Instant, remaining: &mut usize) {
    if root.is_symlink() {
        return;
    }
    let Ok(dir) = fs::read_dir(root) else { return };
    for item in dir.take(1024).flatten() {
        if Instant::now() > deadline || *remaining == 0 {
            return;
        }
        if !item.file_name().to_string_lossy().starts_with("job-")
            || !item.file_type().is_ok_and(|f| f.is_dir())
        {
            continue;
        }
        let path = item.path();
        let marker = path.join(MARKER);
        let Ok(meta) = marker.symlink_metadata() else {
            continue;
        };
        if !meta.is_file()
            || meta.len() != SIGNATURE.len() as u64
            || !meta
                .modified()
                .ok()
                .and_then(|m| m.elapsed().ok())
                .is_some_and(|age| age >= EXPIRE)
        {
            continue;
        }
        if fs::read(marker).is_ok_and(|v| v == SIGNATURE)
            && disposable(&path, 0, remaining, deadline)
        {
            let _ = fs::remove_dir_all(path);
        }
    }
}

impl Studio {
    pub(super) fn recover_jobs(&self) {
        let deadline = Instant::now() + Duration::from_millis(125);
        let mut budget = 16_000;
        let Ok(dir) = fs::read_dir(&self.root) else {
            return;
        };
        for item in dir.take(2048).flatten() {
            if Instant::now() > deadline || budget == 0 {
                return;
            }
            if !item.file_type().is_ok_and(|kind| kind.is_dir()) {
                continue;
            }
            let Ok(project) = self.checked_project(&item.file_name().to_string_lossy()) else {
                continue;
            };
            for leaf in [".studio-exports/.work", ".studio-preview/proxies"] {
                prune(&project.join(leaf), deadline, &mut budget)
            }
        }
    }

    /// Preserve malformed history byte-for-byte. Rebuild only its index on
    /// the next write so a damaged sidecar cannot lock the user out of a scene.
    pub(super) fn export_index(&self, project: &Path, writing: bool) -> Res<V> {
        let file = project.join(".studio/exports.json");
        if file.is_symlink() {
            return Err("导出索引不可为符号链接。".into());
        }
        let bytes = match fs::read(&file) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(json!([])),
            Err(e) => return Err(e.into()),
        };
        let mut data =
            serde_json::from_slice::<V>(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes))
                .unwrap_or_default();
        let invalid = data
            .as_array()
            .is_none_or(|items| items.iter().any(|v| !v.is_object() || !v["id"].is_string()));
        if invalid {
            if writing {
                atomic(
                    &file.with_file_name(format!("exports-recovery-{}.json", Uuid::new_v4())),
                    &bytes,
                )?;
            }
            if !data.is_array() {
                return Ok(json!([]));
            }
        }
        if let Some(items) = data.as_array_mut() {
            items.retain(|v| v.is_object() && v["id"].is_string());
            if writing || !self.jobs.active("export") {
                for item in items {
                    if item["status"] == "rendering" {
                        item["status"] = json!("cancelled");
                        item["error"] = json!("上次导出中断，可重新导出。");
                        item["active"] = json!(false);
                    }
                }
            }
        }
        Ok(data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use std::os::unix::fs::symlink;
    #[cfg(windows)]
    fn symlink(src: &Path, dst: impl AsRef<Path>) -> std::io::Result<()> {
        if src.is_dir() {
            std::os::windows::fs::symlink_dir(src, dst)
        } else {
            std::os::windows::fs::symlink_file(src, dst)
        }
    }
    #[test]
    fn bounded_cleanup() -> Res<()> {
        let tmp = tempfile::tempdir()?;
        let root = tmp.path();
        let make = || -> Res<PathBuf> {
            let dir = scratch(root)?.keep();
            fs::File::options()
                .write(true)
                .open(dir.join(MARKER))?
                .set_modified(SystemTime::now() - EXPIRE - Duration::from_secs(10))?;
            Ok(dir)
        };
        let stale = make()?;
        let fresh = scratch(root)?;
        let untouched = make()?;
        let retained = root.join("job-own");
        fs::create_dir_all(&retained)?;
        let final_file = retained.join("movie.mp4");
        fs::write(&final_file, b"finished")?;
        symlink(&final_file, untouched.join("movie.mp4"))?;
        let alias = root.join("job-alias");
        symlink(&retained, &alias)?;
        prune(root, Instant::now() + Duration::from_secs(1), &mut 100);
        assert!(!stale.exists());
        assert!(untouched.exists() && fresh.path().exists() && alias.is_symlink());
        assert_eq!(fs::read(final_file)?, b"finished");
        let too_large = make()?;
        fs::write(too_large.join("test"), b"")?;
        assert!(!disposable(
            &too_large,
            0,
            &mut 1,
            Instant::now() + Duration::from_secs(1)
        ));
        Ok(())
    }
}
