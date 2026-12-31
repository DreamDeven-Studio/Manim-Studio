# Manim Studio Rust · Windows x64 测试版

[Windows x64 安装程序](https://github.com/DreamDeven-Studio/Manim-Studio/releases/download/v2.0.0-alpha.3/Manim-Studio-Rust-2.0.0-alpha.3-windows-x64-setup.exe)。双击下载的 EXE，安装后从开始菜单或桌面打开 Manim Studio Rust。卸载不会删除项目库。此测试包未签名，尚未在 Windows 真机完成安装验证。

如需免安装版本，可使用[便携版](https://github.com/DreamDeven-Studio/Manim-Studio/archive/refs/heads/rust-v2-windows.zip)。只有便携版需要解压后运行 Restore.cmd。

## 首次运行

- 需要 Windows 10/11 x64 和 Microsoft Edge WebView2 Runtime。项目库与编辑器使用 Mac Rust 版同一套前端。左上角的菜单按钮打开文件、编辑、视图等菜单，右侧是窗口按钮。保存用 Ctrl+S，分屏用 Win+方向键。
- 本机项目保存在 `%LOCALAPPDATA%\Manim Studio Rust\projects`。旧版用户从「文件」选择导入项目库副本，选中包含工程子文件夹的父目录。跨电脑编辑时复制包括隐藏文件在内的整个工程目录并导入，仅打开可信工程。工程不会自动同步。
- 渲染需要 64 位 Python 3.11、FFmpeg 和 FFprobe。确保命令可用后重启应用，从「帮助 → 准备动画运行环境」安装 ManimGL。交互预览需要可用的 OpenGL 显卡驱动。公式还需 LaTeX 和 dvisvgm。
- 如需 Manim Community，在应用目录运行 `py -3.11 runtime\setup-windows-runtime.py --ce`。旁白使用 Windows 本机已安装的系统语音。

## 构建与验证

在 Windows 安装 Visual Studio C++ 生成工具、Windows SDK、Rust MSVC、Node.js 22、Python 3.11 和 WebView2。于源码根目录依次运行

```powershell
npm ci
npm run build
cargo build --locked --release --target x86_64-pc-windows-msvc --manifest-path src-tauri/Cargo.toml
py -3.11 scripts/package-windows.py
```

本次发布包用 Rust 的 x86_64-pc-windows-gnu 目标交叉编译，已验证程序及测试目标编译、前端测试、三档宽度的模拟平台布局和压缩包完整性。尚未在 Windows 桌面实测启动、系统缩放、凭据、语音和显卡渲染。可在解压后的应用目录用 PowerShell 运行以下隐藏窗口检查，退出码 0 表示 WebView2 在独立临时项目库中通过基本界面检查。

```powershell
(Start-Process -FilePath '.\Manim Studio Rust.exe' -ArgumentList '--background-check' -Wait -PassThru).ExitCode
```
