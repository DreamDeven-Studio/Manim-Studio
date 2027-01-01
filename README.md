# Manim Studio

在 Mac 和 Windows 上编写、预览和导出数学动画。Windows 预览版为 **2.0.0-alpha.4**，Mac 公开预览版为 **2.0.0-alpha.3**，使用独立的应用标识和项目库，可以和 Manim Studio 1.x 共存。

[原版公开源码](https://github.com/DreamDeven-Studio/Manim-Studio/tree/6b220a6f5a3142ac2c2bc145b184ebd8f90563e0) · [验收记录](VALIDATION.md) · [许可证](LICENSE) · [第三方组件](THIRD_PARTY.md)

![积木运镜示例](public/starters/camera.png)

## 下载安装

[Windows x64 安装程序](https://github.com/DreamDeven-Studio/Manim-Studio/releases/download/v2.0.0-alpha.4/Manim-Studio-2.0.0-alpha.4-windows-x64-setup.exe) · [Mac Apple 芯片安装镜像](https://github.com/DreamDeven-Studio/Manim-Studio/releases/download/v2.0.0-alpha.3/Manim-Studio-Rust-2.0.0-alpha.3-mac-arm64.dmg) · [Mac 发布说明与校验文件](https://github.com/DreamDeven-Studio/Manim-Studio/releases/tag/v2.0.0-alpha.3)

[Windows 发布说明与校验文件](https://github.com/DreamDeven-Studio/Manim-Studio/releases/tag/v2.0.0-alpha.4)

Windows 双击安装程序，按当前用户安装。[运行环境与验证范围](WINDOWS.md)。Mac 打开 DMG，将应用拖入 Applications。此预发布版未做 Windows 代码签名或 Apple 公证，系统可能提示或阻止运行。安装包包含编辑器，渲染环境需另行准备。

两端共用项目库界面、代码编辑器、时间线和预览组件。系统窗口按钮与快捷键按平台适配。本机工程各自保存。

## Mac 第一次使用

打开 `Manim Studio Rust.app`。本地编辑不需要 Manim Studio 账号。首次启动会建立八个可直接编辑的示例。改名、归档或删除示例后，下次启动会保留这些决定。

- **窗口操作**　在顶部空白处拖动窗口，双击按系统偏好操作。按住 Fn 和 Control 再按方向键，可将当前窗口放到屏幕左半、右半、上半或下半。应用内分屏按当前屏幕可用区域计算，保留菜单栏和 Dock。
- **交互预览**　打开「积木运镜」，在画面上按住中键或 Option 拖动旋转，点击坐标轴端点切换标准视角。把时间线中间的相机关键帧前后移动，观察运镜速度。
- **带旁白的短片**　在「新建项目」中选择「半径与面积 · CE」，点击「预览视频」。在「导出」面板输入旁白，选择画质，点击「生成成片」。会同时保留画面、语音、合成 MP4 和外挂 SRT。旁白更长时延长末帧，字幕不烧录进画面。
- **调整 CE 时间线**　拖动同一条 `self.play` 中的任意动画，会调整整条语句。拖动右端改变时长，向右移动片段会在前面增加等待。向左回移时只缩短编辑器自动添加的等待。循环、条件和由变量控制的时长请在代码里改。
- **直接导出**　从时间线或「文件 → 导出动画…」选择输出格式。可选 MP4、MOV、WebM、GIF 和 PNG 序列。需要声音时使用前三种视频格式。完成后从导出历史定位文件。
- **空间不足时**　程序按数据卷和临时目录中较小的可用空间自动调节资源用量。4 至不足 16 GiB 时降低预览帧率和内存上限，达到 16 GiB 后新任务恢复常规设置。低于 4 GiB 时暂停渲染，仍可编辑、保存。

## 使用 1.x 工程

**先保存旧版中尚未保存的修改。** 下面的操作都保留原件。

1. 复制整个库时，选择「文件 → 导入旧版项目库副本…」，选中包含多个项目子目录的文件夹。旧版常用位置是 `~/Documents/Manim Studio Projects/`。确认导入后，返回项目列表查看副本。
2. 复制单个工程时，选择「文件 → 导入已有工程副本…」，选中含 `scene.py` 的文件夹。单独的 Python 文件可从「文件 → 从本机导入 .py」导入。
3. 批量导入保留文件夹、归档、排序、置顶、关键帧、素材和成片。同名项目加编号。已有源目录对应的副本时会跳过，避免覆盖新版编辑。再次取得同一工程的新版内容时，用单工程导入另存一份。
4. 批量复制先在临时目录完成，检测原工程在导入中是否发生变化，再移动到正式位置。支持时通过 APFS 写时复制节省空间。回收站、临时渲染、上次操作指令和旧 AI 提案不随库搬迁。符号链接及特殊文件会中止导入。代码内自行写死的外部路径需要在副本内调整。

应用数据保存在 `~/Library/Application Support/Manim Studio Rust/`。工程位于 `projects/<项目名>/`，可编辑入口是 `scene.py`，导出目录是 `.studio-exports/`。备份时保留整个项目目录，包括以点开头的文件和子目录。新版不会自动同步或修改旧版安装及其项目库。

## 从源码构建

目标为 macOS 13 或更高版本，已在 Apple Silicon 上实际构建。需要 Xcode 命令行工具、稳定版 Rust、Node.js 22 与 npm。渲染需要 Python 3.11、FFmpeg 和 Pango。使用 Homebrew 时可按需安装缺少的依赖。

```sh
brew install python@3.11 ffmpeg pkg-config pango cairo
npm ci
npm run mac:build
```

构建产物在 `build/Manim Studio.app`。传入其他目录可执行 `npm run mac:build -- /path/to/output`。构建脚本只替换同一应用标识的目标，使用本机临时签名。首次安装依赖通常需要联网。运行应用本身无需 Node.js 或 Electron。

### 准备渲染环境

在已配置的 Mac 上可以直接使用。新机器需要时分别运行下面的命令，已有环境会原样保留。

```sh
npm run mac:setup
npm run mac:setup-ce
```

- 第一条安装 ManimGL 1.7.2。应用中也可从「帮助 → 准备动画运行环境」检查。默认 Python 为应用数据目录下的 `runtime/venv/bin/python3`。找不到独立环境时也会检查旧版本机的兼容运行库。
- 第二条安装可选的 Manim Community 0.22.1。默认 Python 为应用数据目录下的 `ce/bin/python3`。CE 使用 Cairo 视频预览，交互相机和画布几何工具使用 ManimGL。
- 两个版本分开安装。开发时可在对应命令后加 `-- --development`，在仓库内建立 `.runtime/` 或 `.ce/`。自定义位置使用 `MANIM_STUDIO_RUNTIME_ROOT`（包含 `venv` 的目录）和 `MANIM_STUDIO_CE_ROOT`（包含 `bin` 的环境目录）。
- 公式排版需要可执行的 `latex` 和 `dvisvgm`。旁白使用 macOS 自带的 `say`，可用 `MANIM_STUDIO_VOICE` 指定已安装的系统语音。Blender 的 PNG 序列可直接导入，反向转换需另装 Blender，见 [转换脚本](scripts/manim-to-blender.py)。

## 技术范围

| 部分 | 实现 |
| --- | --- |
| 桌面应用 | Rust、Tauri 2、系统 WKWebView，处理窗口、菜单、退出保存、后台工作进程和取消 |
| 编辑器 | React、TypeScript、Monaco，保留对象参数、分镜、时间线、布局和快捷键 |
| 渲染 | Python ManimGL 与 Manim Community。精确帧和实时预览通过本机二进制通道传递，Rust 管理缓存与媒体读取 |
| 导出 | Rust 管理任务、临时文件和历史记录，FFmpeg 处理封装、转码和混音 |
| 项目与导入 | Rust 管理创建、复制、分组、归档、回收站、撤销和旧库导入。保留 GeoGebra、Blender 序列、教学工程和 Python 辅助工具 |

可选助手支持本机 Codex CLI 或配置的兼容 API。发送前核对目标服务和本次内容，服务商可能按量计费。API 密钥存入此应用自己的 macOS 钥匙串条目。生成的提案先做静态检查，再交给使用者审阅。应用前会检查原代码、对象及关键帧是否已改变。

**只运行可信的 Python 代码。** 打开 ManimGL 工程可能立即执行预览。动画脚本拥有当前用户可用的本机权限。静态检查无法保证任意第三方代码安全。教学项目浏览在网络不可用时可显示缓存目录，首次获取工程内容需要联网。导入前请自行核实素材来源和许可。

本地版未接入商店购买、发布签名或旧版自动更新。没有附带专用角色素材，相关工具需提供有权使用的资源。官网和原版发行渠道不受影响。

## 验证

```sh
npm test
npm run test:render
npm run test:app
```

`npm test` 构建界面并运行基础测试。`test:render` 需要两套渲染环境，实际用 FFmpeg 检查输出。先运行 `mac:build` 再运行 `test:app`。它会校验签名，并使用不可见窗口和独立的临时项目库。也可执行 `npm run test:app -- "/path/to/Manim Studio Rust.app"`。普通的 `npm start` 会打开实际应用窗口。

可选的公式渲染测试需要能直接执行 LaTeX 和 dvisvgm。运行 `bash scripts/rust-env.sh test --manifest-path src-tauri/Cargo.toml --release --locked --lib -- formula_frame --ignored`。

## 许可

Copyright © 2026 DreamDeven-Studio

项目自有代码、示例、图形与界面组件按 GNU GPL 第 3 版或任何后续版本授权（GPL-3.0-or-later），不提供任何担保。第三方作品保留原许可。Manim Studio 是独立项目。问题反馈请附系统版本、复现步骤和已脱敏的日志。
