use super::*;
use std::{process::Command, sync::atomic::Ordering};
impl Studio {
    pub fn busy_on_close(&self) -> bool {
        ["setup", "export", "ai", "ce-ai"]
            .iter()
            .any(|job| self.jobs.active(job))
    }
    pub fn shutdown(&self) {
        self.stop_live();
        self.stop_exact();
        self.jobs.all()
    }
    pub fn zoom(&self) -> f64 {
        num(&self.settings.read().unwrap()["uiZoom"]).clamp(0.8, 1.6)
    }
    pub fn language(&self, choice: &V, preferences: &V) -> Res<V> {
        let valid = ["zh-Hans", "zh-Hant", "en", "ja", "ko", "system"];
        if let Some(s) = choice.as_str().filter(|v| valid.contains(v)) {
            self.update(json!({"language":s}))?
        }
        let settings = self.settings.read().unwrap();
        let choice = text(&settings["language"]);
        let language = if choice == "system" {
            preferences
                .as_array()
                .into_iter()
                .flatten()
                .find_map(|v| {
                    let s = text(v).to_ascii_lowercase();
                    match s.split(['-', '_']).next()? {
                        "zh" => Some(
                            if ["hant", "tw", "hk", "mo"].iter().any(|tag| s.contains(tag)) {
                                "zh-Hant"
                            } else {
                                "zh-Hans"
                            },
                        ),
                        "en" => Some("en"),
                        "ja" => Some("ja"),
                        "ko" => Some("ko"),
                        _ => None,
                    }
                })
                .unwrap_or("en")
        } else {
            choice
        };
        Ok(json!({"choice":choice,"language":language}))
    }
    pub fn dispatch(self: &Arc<Self>, op: &str, a: &V) -> Res<V> {
        let x = &a[0];
        match op {
            "browse-3b1b"
            | "list-3b1b-year"
            | "list-3b1b-files"
            | "inspect-3b1b-project"
            | "import-3b1b"
            | "resolve-3b1b-dependencies" => self.lessons(op, a),
            "save-provider" => self.save_provider(x),
            "request-ai"
            | "cancel-ai"
            | "apply-ai-proposal"
            | "reject-ai-proposal"
            | "check-deepseek"
            | "ce-film-generate-code"
            | "ce-film-cancel-generate" => self.ai(op, a),
            "ce-film-run" => self.film(x),
            "ce-film-inspect" | "ce-film-load-settings" | "ce-film-save-settings" => {
                self.ce_settings(op, x)
            }
            "import-ggb" | "import-source" | "import-existing" | "import-library"
            | "import-blender" => self.import(op, x),
            "get-config" => Ok(self.config()),
            "language" => self.language(x, &a[1]),
            "runtime-inspect" => Ok(self.inspect()),
            "runtime-install" => self.install(),
            "runtime-cancel" => {
                self.jobs.cancel("setup");
                Ok(self.inspect())
            }
            "open-runtime-setup" => {
                self.emit("studio:runtime-open", V::Null);
                Ok(V::Null)
            }
            "get-app-version" => Ok(json!(env!("CARGO_PKG_VERSION"))),
            "get-update-status" | "check-for-updates" | "download-update" | "install-update"
            | "update-prepared" => Ok(
                json!({"state":"disabled","supported":false,"message":"Rust 开发版使用独立构建，不会安装旧版更新。"}),
            ),
            "set-ui-zoom" => {
                let factor = (num(x).clamp(0.8, 1.6) * 10.).round() / 10.;
                self.update(json!({"uiZoom":factor}))?;
                Ok(json!(factor))
            }
            "list-fonts" => self.list_fonts(),
            "import-font" => self.import_font(),
            "font-css" => Ok(json!(self.font_css(text(x))?)),
            "list-projects"
            | "create-project"
            | "create-project-folder"
            | "duplicate-project"
            | "pin-project"
            | "archive-project"
            | "set-project-folder"
            | "rename-project-folder"
            | "update-project-folder"
            | "read-scene"
            | "save-scene"
            | "undo-scene" => self.library(op, a),
            "rename-project"
            | "select-project"
            | "trash-project"
            | "restore-project"
            | "trash-project-folder" => {
                let _guard = self.transport.lock().unwrap();
                if self.jobs.active("export") {
                    return Err("导出中，请等待完成或取消。".into());
                }
                self.stop_exact();
                self.stop_live();
                self.jobs.stop("proxy");
                self.library(op, a)
            }
            "list-scenes" => Ok(json!(projects::scenes(&fs::read_to_string(
                self.project()?.join("scene.py")
            )?))),
            "list-exports" => self.exports(&self.project()?),
            "get-last-frame" => Ok(json!(self.poster(&self.project()?))),
            "open-project" => Ok(json!(Command::new("/usr/bin/open")
                .arg(self.project()?)
                .status()?
                .success())),
            "open-export" => {
                let p = Path::new(text(x)).canonicalize()?;
                if !p.starts_with(self.project()?.join(".studio-exports").canonicalize()?)
                    || (!p.is_dir()
                        && !matches!(
                            p.extension().and_then(|s| s.to_str()),
                            Some("mp4" | "mov" | "gif" | "webm" | "srt")
                        ))
                {
                    return Ok(json!(false));
                }
                Ok(json!(Command::new("/usr/bin/open")
                    .arg("-R")
                    .arg(p)
                    .status()?
                    .success()))
            }
            "scene-duration" => self.helper("scene_duration.py", x),
            "plan-object-deletion" => self.helper(
                "object_delete.py",
                &json!({"source":x,"target":a[1],"scene":a[2],"project":self.project()?}),
            ),
            "plan-object-position" => self.helper("object_position.py", x),
            "workbench-plan" => self.helper("interactive_workbench.py", x),
            "workbench-execute" => self.workbench(x),
            "list-animation-catalog" | "list-api-catalog" => {
                self.helper("catalog.py", &json!(op == "list-animation-catalog"))
            }
            "render-library-example" => self.example(text(&a[1])),
            "enable-light-rendering" => {
                if self.jobs.active("export") || self.jobs.active("live") {
                    return Err("请先停止渲染。".into());
                }
                let issue = self.storage_issue_for(true);
                if !issue.is_empty() {
                    return Err(issue.into());
                }
                self.light.store(true, Ordering::Relaxed);
                Ok(json!({"ok":true}))
            }
            "preview-quality" => {
                self.quality(text(x));
                Ok(json!({"ok":true}))
            }
            "get-proxy" | "generate-proxy" => self.proxy(a, op == "generate-proxy"),
            "get-base-transforms"
            | "get-object-keyframes"
            | "save-object-keyframes"
            | "save-base-transforms" => self.tracks(op, x),
            "run-scene" | "restart-scene" | "seek-live-scene" => {
                let _guard = self.transport.lock().unwrap();
                if op == "seek-live-scene" {
                    self.seek_live(a)
                } else if truth(&x["exportVideo"]) {
                    self.export(x)
                } else {
                    self.launch_live(x, None)
                }
            }
            "stop-scene" => {
                self.jobs.cancel("export");
                self.stop_live();
                self.stop_exact();
                self.jobs.stop("proxy");
                Ok(json!({"ok":true,"message":"已停止"}))
            }
            "seek-exact-frame" => self.seek(a),
            "mac-input"
            | "mac-ack"
            | "place-object"
            | "set-preview-visible"
            | "set-interaction-shortcuts"
            | "set-interaction-mode"
            | "capture-camera"
            | "capture-object-transform"
            | "set-paused"
            | "toggle-pause"
            | "set-camera-view"
            | "focus-object"
            | "set-point-label"
            | "set-object-visibility"
            | "begin-character-target"
            | "preview-object-position"
            | "start-modal-transform"
            | "reset-selected-position"
            | "undo-live-transform"
            | "redo-live-transform" => self.live_command(op, a),
            "ensure-character-assets" => {
                let source = self.home.join("character_assets");
                if !source.is_dir() {
                    return Err("公开版未附带专用角色素材，请先准备有权使用的资源。".into());
                }
                copy_tree(
                    &source,
                    &self.project()?.join(".studio/assets/character"),
                    &[],
                )?;
                Ok(json!({"ok":true}))
            }
            "audio-load" | "audio-save" | "audio-add" => self.audio(op, a),
            _ => Err(format!("未知操作 {op}").into()),
        }
    }
}
