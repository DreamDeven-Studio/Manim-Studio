#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
#[cfg(target_os = "macos")]
mod tiling;
use manim_studio_rs::{Res, Studio};
use serde_json::{json, Value as V};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    AppHandle, Emitter, Manager, State, WebviewWindow,
};
#[derive(Default)]
struct Document {
    doc: Mutex<V>,
    menu: Mutex<V>,
    closing: Mutex<Option<String>>,
    approved: AtomicBool,
    qa: bool,
}
fn menu(app: &AppHandle, lang: &str) -> tauri::Result<()> {
    let messages: V =
        serde_json::from_str(include_str!("../../runtime/messages.json")).unwrap_or_default();
    let index = match lang {
        "en" => 0,
        "zh-Hant" => 1,
        "ja" => 2,
        "ko" => 3,
        _ => 4,
    };
    let tr = |s: &str| messages[s][index].as_str().unwrap_or(s).to_owned();
    let item = |code: &str, s: &str, acc: &str| {
        MenuItemBuilder::with_id(code, tr(s))
            .accelerator(acc)
            .build(app)
    };
    #[cfg(target_os = "macos")]
    let main = SubmenuBuilder::new(app, "Manim Studio")
        .about_with_text(tr("关于 Manim Studio"), None)
        .separator()
        .item(&item("settings", "设置…", "CmdOrCtrl+,")?)
        .text("openShortcuts", tr("快捷键设置…"))
        .separator()
        .services_with_text(tr("服务"))
        .separator()
        .hide_with_text(tr("隐藏 Manim Studio"))
        .hide_others_with_text(tr("隐藏其他应用"))
        .show_all_with_text(tr("显示全部"))
        .separator()
        .item(&item("quitStudio", "退出 Manim Studio", "CmdOrCtrl+Q")?)
        .build()?;
    #[cfg(windows)]
    let main = SubmenuBuilder::new(app, "Manim Studio")
        .item(&item("settings", "设置…", "CmdOrCtrl+,")?)
        .text("openShortcuts", tr("快捷键设置…"))
        .text("quitStudio", tr("退出 Manim Studio"))
        .build()?;
    let file = SubmenuBuilder::new(app, tr("文件"))
        .item(&item("newProject", "新建项目…", "CmdOrCtrl+N")?)
        .text("openProjects", tr("打开项目列表"))
        .text(
            "import-existing",
            match lang {
                "en" => "Import Manim Studio Project…",
                "ko" => "Manim Studio 프로젝트 가져오기…",
                "ja" => "Manim Studio プロジェクトを読み込む…",
                "zh-Hant" => "匯入既有工程副本…",
                _ => "导入已有工程副本…",
            },
        )
        .text("import-library", tr("导入旧版项目库副本…"))
        .text("import-py", tr("从本机导入 .py"))
        .separator()
        .text("save", tr("保存场景"))
        .text("importGgb", tr("导入 GeoGebra 文件…"))
        .text("openFolder", tr("打开项目文件夹"))
        .separator()
        .text("export", tr("导出动画…"))
        .separator()
        .close_window_with_text(tr("关闭窗口"))
        .build()?;
    #[cfg(target_os = "macos")]
    let speech = SubmenuBuilder::new(app, tr("语音"))
        .text("startSpeaking", tr("开始朗读"))
        .text("stopSpeaking", tr("停止朗读"))
        .build()?;
    let edit = SubmenuBuilder::new(app, tr("编辑"))
        .text("undo", tr("撤销"))
        .text("redo", tr("重做"))
        .separator()
        .cut_with_text(tr("剪切"))
        .copy_with_text(tr("复制"))
        .paste_with_text(tr("粘贴"))
        .select_all_with_text(tr("全选"));
    #[cfg(target_os = "macos")]
    let edit = edit.separator().item(&speech);
    let edit = edit.build()?;
    let view = SubmenuBuilder::new(app, tr("视图"))
        .text("toggleTimeline", tr("显示 / 隐藏时间线"))
        .text("toggleConsole", tr("显示 / 隐藏运行日志"))
        .text("focusPreview", tr("专注预览"))
        .separator()
        .item(&item("resetZoom", "实际大小", "CmdOrCtrl+0")?)
        .item(&item("zoomIn", "放大", "CmdOrCtrl+=")?)
        .item(&item("zoomOut", "缩小", "CmdOrCtrl+-")?)
        .separator()
        .fullscreen_with_text(tr("进入 / 退出全屏"))
        .build()?;
    let animation = SubmenuBuilder::new(app, tr("动画"))
        .text("playPause", tr("播放 / 暂停"))
        .text("startPreview", tr("从播放头实时预览"))
        .text("stopPreview", tr("停止预览"))
        .separator()
        .text("focusLive", tr("专注实时预览"))
        .separator()
        .text("insertKeyframe", tr("插入变换关键帧"))
        .build()?;
    let window = SubmenuBuilder::new(app, tr("窗口"))
        .minimize_with_text(tr("最小化"))
        .maximize_with_text(tr("缩放窗口"));
    #[cfg(target_os = "macos")]
    let window = window
        .separator()
        .bring_all_to_front_with_text(tr("前置全部窗口"));
    let window = window.build()?;
    let help = SubmenuBuilder::new(app, tr("帮助"))
        .text("shortcutHelp", tr("快捷键设置…"))
        .text("docs", tr("ManimGL 使用文档"))
        .text("setup", tr("准备动画运行环境"))
        .build()?;
    app.set_menu(
        MenuBuilder::new(app)
            .items(&[&main, &file, &edit, &view, &animation, &window, &help])
            .build()?,
    )?;
    #[cfg(windows)]
    if let Some(w) = app.get_webview_window("main") {
        w.hide_menu()?;
    }
    // AppKit inserts the system tiling commands and their Fn-Control
    // equivalents into this specific submenu. Rebind on language changes.
    #[cfg(target_os = "macos")]
    window.set_as_windows_menu_for_nsapp()?;
    #[cfg(target_os = "macos")]
    help.set_as_help_menu_for_nsapp()?;
    Ok(())
}
fn request_close(w: &WebviewWindow) {
    let d = w.state::<Document>();
    let data = d.doc.lock().unwrap().clone();
    if d.closing.lock().unwrap().is_some() {
        return;
    }
    if data["busy"] == true || w.state::<Arc<Studio>>().busy_on_close() {
        rfd::MessageDialog::new()
            .set_title("Manim Studio")
            .set_description("操作仍在进行，请先完成或取消，再关闭窗口。")
            .show();
        return;
    }
    if data["dirty"] == true {
        use rfd::{MessageButtons, MessageDialogResult};
        let result = rfd::MessageDialog::new()
            .set_title("Manim Studio")
            .set_description("保存当前场景的更改？")
            .set_buttons(MessageButtons::YesNoCancelCustom(
                "保存".into(),
                "不保存".into(),
                "取消".into(),
            ))
            .show();
        match result {
            MessageDialogResult::Yes | MessageDialogResult::Custom(_)
                if result == MessageDialogResult::Yes
                    || result == MessageDialogResult::Custom("保存".into()) =>
            {
                let id = uuid::Uuid::new_v4().to_string();
                *d.closing.lock().unwrap() = Some(id.clone());
                let _ = w.emit("studio", ("close-save", id));
                return;
            }
            MessageDialogResult::No => (),
            MessageDialogResult::Custom(ref s) if s == "不保存" => (),
            _ => return,
        }
    }
    d.approved.store(true, Ordering::Release);
    let _ = w.close();
}
// Read the actual AppKit menu and geometry without activating a window
// or forwarding synthetic shortcuts to the user's desktop.
#[cfg(target_os = "macos")]
#[tauri::command]
fn inspect_window(
    window: WebviewWindow,
    doc: State<'_, Document>,
    arrow: Option<u16>,
) -> Result<V, String> {
    use objc2_app_kit::{
        NSApplication, NSMenu, NSWindow, NSWindowButton, NSWindowStyleMask, NSWindowTitleVisibility,
    };
    if !doc.qa {
        return Err("Background checks only".into());
    }
    let mtm = objc2::MainThreadMarker::new().ok_or("AppKit requires main thread")?;
    let app = NSApplication::sharedApplication(mtm);
    let ptr = window.ns_window().map_err(|e| e.to_string())?;
    // The main-thread window handle owns this NSWindow for the synchronous call.
    let native = unsafe { &*ptr.cast::<NSWindow>() };
    if let Some(key) = arrow {
        use objc2_app_kit::NSEventModifierFlags as F;
        if native.isVisible() || !tiling::apply(native, key, F::Control | F::Function, true) {
            return Err("Hidden window tiling failed".into());
        }
    }
    let work = native.screen().ok_or("Missing screen")?.visibleFrame();
    let frame = native.frame();
    let mut buttons = Vec::new();
    for kind in [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ] {
        let button = native
            .standardWindowButton(kind)
            .ok_or("Missing window control")?;
        let rect = button.convertRect_toView(button.bounds(), None);
        buttons.push(json!([
            rect.origin.x,
            frame.size.height - rect.origin.y - rect.size.height,
            rect.size.width,
            rect.size.height
        ]));
    }
    fn collect(menu: &NSMenu, items: &mut Vec<V>) {
        for item in menu.itemArray().iter() {
            if let Some(sub) = item.submenu() {
                collect(&sub, items);
            } else if let Some(action) = item.action() {
                items.push(json!([
                    item.title().to_string(),
                    action.to_string(),
                    item.keyEquivalent().to_string(),
                    item.keyEquivalentModifierMask().bits()
                ]));
            }
        }
    }
    let mut items = Vec::new();
    let menu = app.windowsMenu().ok_or("Missing native Window menu")?;
    collect(&menu, &mut items);
    Ok(
        json!({"origin":[frame.origin.x,frame.origin.y],"work":[work.origin.x,work.origin.y,work.size.width,work.size.height],"items":items,"lights":buttons,"size":[frame.size.width,frame.size.height],
        "overlay":native.titleVisibility()==NSWindowTitleVisibility::Hidden && native.titlebarAppearsTransparent() && native.styleMask().contains(NSWindowStyleMask::FullSizeContentView),
        "resizable":native.styleMask().contains(NSWindowStyleMask::Resizable),"visible":native.isVisible()}),
    )
}

#[tauri::command]
async fn dispatch(
    window: WebviewWindow,
    host: State<'_, Arc<Studio>>,
    doc: State<'_, Document>,
    op: String,
    args: V,
) -> Result<V, String> {
    let trusted = window.url().is_ok_and(|u| editor_origin(&u));
    if !trusted || window.label() != "main" || !args.is_array() {
        return Err("无效的请求。".into());
    }
    let s = host.inner().clone();
    let ok = json!({"ok":true});
    let x = &args[0];
    match op.as_str() {
        #[cfg(windows)]
        "window-action" => {
            let result = match x.as_str() {
                Some("minimize") => window.minimize(),
                Some("maximize") if window.is_maximized().unwrap_or(false) => window.unmaximize(),
                Some("maximize") => window.maximize(),
                Some("close") => window.close(),
                Some("menu") => window.popup_menu(&window.menu().ok_or("菜单尚未就绪")?),
                _ => return Err("无效窗口操作".into()),
            };
            result.map_err(|e| e.to_string())?;
            return Ok(ok);
        }
        "qa-resize" if doc.qa => {
            let width = x.as_u64().unwrap_or(1320).clamp(600, 1470);
            let height = args[1].as_u64().unwrap_or(820).clamp(360, 900);
            window
                .set_size(tauri::LogicalSize::new(width as f64, height as f64))
                .map_err(|e| e.to_string())?;
            return Ok(ok);
        }
        "qa-report" if doc.qa => {
            println!("STUDIO_QA {x}");
            #[cfg(windows)]
            if x["done"] == true && std::env::var_os("GITHUB_ACTIONS").is_some() {
                if let Some(dir) = std::env::var_os("RUNNER_TEMP") {
                    let _ = std::fs::write(PathBuf::from(dir).join("studio-qa.json"), x.to_string());
                }
            }
            if x["done"] == true {
                window
                    .app_handle()
                    .exit(if x["ok"] == true { 0 } else { 1 });
            }
            return Ok(ok);
        }
        "startup-health" => {
            if doc.qa {
                println!("STARTUP {x}");
                if x == true {
                    let active = window.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(700));
                        let file = active
                            .app_handle()
                            .path()
                            .resource_dir()
                            .ok()
                            .map(|root| root.join("BackgroundCheck.js"));
                        let checked = file
                            .filter(|path| path.is_file())
                            .and_then(|path| std::fs::read_to_string(path).ok());
                        if let Err(e) = active.eval(
                            checked
                                .as_deref()
                                .unwrap_or(include_str!("../../tests/webview.js")),
                        ) {
                            eprintln!("Background check: {e}");
                            active.app_handle().exit(3);
                        }
                    });
                }
                if x == false {
                    let _=window.eval("window.__TAURI__.core.invoke(\"dispatch\",{op:\"qa-report\",args:[{error:document.body.innerText.slice(0,300),done:true,ok:false}]})");
                }
            } else if !window.is_visible().unwrap_or(false) {
                let _ = window.show();
                let _ = window.set_focus();
            }
            return Ok(ok);
        }
        "menu-state" => {
            *doc.menu.lock().unwrap() = x.clone();
            return Ok(ok);
        }
        "document-state" => {
            *doc.doc.lock().unwrap() = x.clone();
            return Ok(ok);
        }
        "close-saved" => {
            let matching = doc.closing.lock().unwrap().take().as_deref() == x.as_str();
            if matching && args[1] == true {
                doc.approved.store(true, Ordering::Release);
                let _ = window.close();
            }
            return Ok(ok);
        }
        "show-native-preview" => {
            let _ = window.emit("studio", ("menu-command", "focusPreview"));
            return Ok(ok);
        }
        "set-preview-bounds" => return Ok(ok), // The viewport is part of the webview.
        "window" => {
            match x.as_str() {
                Some("minimize") => {
                    let _ = window.minimize();
                }
                Some("maximize") => {
                    let _ = window.maximize();
                }
                Some("close") => {
                    let _ = window.close();
                }
                _ => (),
            }
            return Ok(json!({"maximized":window.is_maximized().unwrap_or(false)}));
        }
        _ => (),
    }
    if doc.qa && op == "set-preview-visible" {
        eprintln!("QA visible {x}");
    }
    if !doc.qa
        && (matches!(
            op.as_str(),
            "request-ai" | "ce-film-generate-code" | "apply-ai-proposal"
        ) || op == "inspect-3b1b-project" && args[3] == true)
    {
        let config = host
            .dispatch("get-config", &json!([]))
            .map_err(|e| e.to_string())?;
        let target = if config["provider"] == "codex" {
            "Codex".into()
        } else {
            config["baseUrl"].as_str().unwrap_or_default().to_owned()
        };
        let (title, message) = if op == "apply-ai-proposal" {
            (
                "应用已审阅的修改？",
                "合并结果将写入当前工程，原代码保留在撤销记录中。运行前请确认你信任这些代码。"
                    .to_owned(),
            )
        } else {
            let body = match op.as_str() {
                "request-ai" => "本次需求、当前场景代码和绑定的对象名",
                "inspect-3b1b-project" => "所选公开项目的场景源码和场景摘要",
                _ => "本次成片需求和提供的场景代码",
            };
            ("发送给动画助手？",format!("将把{body}发送给 {target}。服务商可能按用量计费。校验未通过时最多再请求两次修复。"))
        };
        let approved = tauri::async_runtime::spawn_blocking(move || {
            matches!(
                rfd::MessageDialog::new()
                    .set_title(title)
                    .set_description(message)
                    .set_buttons(rfd::MessageButtons::OkCancel)
                    .show(),
                rfd::MessageDialogResult::Ok
            )
        })
        .await
        .map_err(|e| e.to_string())?;
        if !approved {
            return Ok(json!({"ok":false,"canceled":true,"message":"已取消。"}));
        }
    }
    let command = op.clone();
    let result = tauri::async_runtime::spawn_blocking(move || s.dispatch(&command, &args))
        .await
        .map_err(|e| e.to_string())?;
    match result {
        Ok(v) => {
            if op == "set-ui-zoom" {
                window.set_zoom(host.zoom()).map_err(|e| e.to_string())?
            }
            if op == "language" {
                menu(
                    window.app_handle(),
                    v["language"].as_str().unwrap_or("zh-Hans"),
                )
                .map_err(|e| e.to_string())?
            }
            Ok(v)
        }
        Err(e) => {
            if doc.qa {
                eprintln!("{op}: {e}")
            }
            if op.starts_with("audio-")
                || matches!(
                    op.as_str(),
                    "read-scene"
                        | "list-projects"
                        | "save-provider"
                        | "font-css"
                        | "import-font"
                        | "list-fonts"
                        | "language"
                        | "get-config"
                        | "get-object-keyframes"
                        | "get-base-transforms"
                        | "list-scenes"
                        | "list-exports"
                        | "get-proxy"
                        | "list-animation-catalog"
                        | "list-api-catalog"
                )
            {
                return Err(e.to_string());
            }
            Ok(json!({"ok":false,"message":e.to_string()}))
        }
    }
}
#[cfg(windows)]
#[tauri::command]
fn inspect_window() -> Result<V, String> {
    Err("AppKit only".into())
}
fn editor_origin(url: &url::Url) -> bool {
    url.port().is_none()
        && (if cfg!(windows) {
            url.scheme() == "http" && url.host_str() == Some("tauri.localhost")
        } else {
            url.scheme() == "tauri" && url.host_str() == Some("localhost")
        })
}
fn main() -> Res<()> {
    let qa = std::env::args().any(|s| s == "--background-check");
    let temp = if qa { Some(tempfile::tempdir()?) } else { None };
    let home = if let Some(dir) = &temp {
        dir.path().to_owned()
    } else {
        #[cfg(windows)]
        let path = PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("缺少用户目录")?)
            .join("Manim Studio Rust");
        #[cfg(target_os = "macos")]
        let path = PathBuf::from(std::env::var_os("HOME").ok_or("缺少用户目录")?)
            .join("Library/Application Support/Manim Studio Rust");
        path
    };
    std::fs::create_dir_all(&home)?;
    let lock = std::fs::File::create(home.join(".session"))?;
    if fs2::FileExt::try_lock_exclusive(&lock).is_err() {
        return Err("Manim Studio 正在运行。".into());
    }
    let mut context = tauri::generate_context!();
    #[cfg(windows)]
    {
        context.config_mut().app.windows[0].decorations = false;
    }
    if qa {
        context.config_mut().app.windows[0].incognito = true;
        context.config_mut().app.windows[0].background_throttling =
            Some(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
    }
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(false);
    #[allow(unused_mut)]
    let mut app = builder
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("local-editor")
                .on_navigation(|_, url| {
                    editor_origin(url)
                        && matches!(
                            url.path(),
                            "" | "/" | "/index.html" | "/add_menu.html" | "/floating_menu.html"
                        )
                })
                .build(),
        )
        .manage(Document {
            qa,
            ..Default::default()
        })
        .register_asynchronous_uri_scheme_protocol("studio-preview", |ctx, request, responder| {
            let media = ctx.app_handle().state::<Arc<Studio>>().media.clone();
            tauri::async_runtime::spawn_blocking(move || responder.respond(media.serve(request)));
        })
        .invoke_handler(tauri::generate_handler![dispatch, inspect_window])
        .setup(move |app| {
            let runtime = app.path().resource_dir()?.join("runtime");
            let handle = app.handle().clone();
            let s = Studio::new(
                home,
                runtime,
                Arc::new(move |key, data| {
                    if qa
                        && matches!(
                            key,
                            "studio:preview-status"
                                | "studio:live-time"
                                | "studio:mac-preview-frame"
                                | "studio:scene-status"
                        )
                    {
                        eprintln!("QA {key}: {data}");
                    }
                    let _ = handle.emit_to("main", "studio", (key, data));
                }),
            )
            .map_err(|e| e as Box<dyn std::error::Error>)?;
            if qa
                && s.dispatch("get-config", &json!([]))
                    .is_ok_and(|v| v["runtimeReady"] == false)
            {
                eprintln!("QA: ManimGL not found");
            }
            let zoom = s.zoom();
            app.manage(s);
            let w = app.get_webview_window("main").ok_or("缺少窗口")?;
            w.set_zoom(zoom)?;
            #[cfg(target_os = "macos")]
            tiling::install(&w)?;
            let window = w.clone();
            w.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if !qa && !window.state::<Document>().approved.load(Ordering::Acquire) {
                        api.prevent_close();
                        let win = window.clone();
                        let _ = window.run_on_main_thread(move || request_close(&win));
                    }
                }
            });
            if qa {
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(365));
                    w.app_handle().exit(2);
                });
            } else {
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(6));
                    if !w.is_visible().unwrap_or(true) {
                        let _ = w.show();
                    }
                });
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            let Some(w) = app.get_webview_window("main") else {
                return;
            };
            let key = event.id().as_ref();
            let state = app.state::<Document>();
            if state.qa {
                return;
            }
            match key {
                #[cfg(target_os = "macos")]
                "startSpeaking" | "stopSpeaking" => {
                    let start = key == "startSpeaking";
                    let _ = app.run_on_main_thread(move || {
                        if let Some(mtm) = objc2::MainThreadMarker::new() {
                            let action = if start {
                                objc2::sel!(startSpeaking:)
                            } else {
                                objc2::sel!(stopSpeaking:)
                            };
                            // Standard one-argument Cocoa responder actions. The
                            // active text view owns the selection and speech.
                            unsafe {
                                objc2_app_kit::NSApplication::sharedApplication(mtm)
                                    .sendAction_to_from(action, None, None);
                            }
                        }
                    });
                }
                "focusLive" | "shortcutHelp" => {
                    let command = if key == "focusLive" {
                        "focusPreview"
                    } else {
                        "openShortcuts"
                    };
                    let _ = w.emit("studio", ("menu-command", command));
                }
                "quitStudio" => {
                    let _ = w.close();
                }
                "docs" => {
                    let _ = std::process::Command::new(if cfg!(windows) {
                        "explorer.exe"
                    } else {
                        "/usr/bin/open"
                    })
                    .arg("https://3b1b.github.io/manim/")
                    .spawn();
                }
                "setup" => {
                    let _ = w.emit("studio", ("runtime-open", V::Null));
                }
                "import-existing" | "import-library" | "import-py" => {
                    let m = state.menu.lock().unwrap();
                    if m["blocked"] != true {
                        let _ = w.emit("studio", ("import-existing", key));
                    }
                }
                _ => {
                    let _ = w.emit("studio", ("menu-command", key));
                }
            }
        })
        .build(context)?;
    if qa {
        #[cfg(target_os = "macos")]
        app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
    }
    app.run(move |app, event| {
        if let tauri::RunEvent::ExitRequested { api, .. } = &event {
            if !qa && !app.state::<Document>().approved.load(Ordering::Acquire) {
                if let Some(w) = app.get_webview_window("main") {
                    api.prevent_exit();
                    let _ = w.close();
                }
            }
        }
        if let tauri::RunEvent::Exit = event {
            if let Some(s) = app.try_state::<Arc<Studio>>() {
                s.shutdown();
            }
            if let Some(t) = &temp {
                let _ = std::fs::remove_dir_all(t.path());
            }
            let _ = fs2::FileExt::unlock(&lock);
        }
    });
    Ok(())
}
