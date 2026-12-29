# 第三方组件

Manim Studio Rust 基于 [Manim Studio 1.0.30-open.1](https://github.com/DreamDeven-Studio/Manim-Studio/tree/6b220a6f5a3142ac2c2bc145b184ebd8f90563e0) 和同一项目的 Mac 编辑器改动。项目自有内容依照 [GPL-3.0-or-later](LICENSE) 提供。

- Rust 桌面端使用 Tauri、serde_json、reqwest 等组件，精确版本见 `src-tauri/Cargo.lock`。系统 WebKit、钥匙串、语音和 AppKit 由 macOS 提供。
- 编辑器使用 React、Lucide、Monaco Editor 等组件，构建工具包含 Vite 和 TypeScript。版本见 `package-lock.json`。`scripts/prepare-editor.cjs` 将本机 Monaco、许可和第三方声明放入 `public/monaco`，并把 WebKit 的剪贴板预写处理限定到编辑器内的可信输入事件。该目录在构建时生成。
- 得意黑 Smiley Sans 保留原版权和 SIL Open Font License 1.1，见源码中的 `public/fonts/OFL-SmileySans.txt`。
- 构建时 `scripts/notices.py` 从实际安装的依赖收集许可说明，写入应用包的 `Contents/Resources/Licenses/Dependencies.txt`。同目录提供本说明、项目许可和字体许可。
- Python 依赖分别安装到本机环境，包括 [ManimGL](https://github.com/3b1b/manim) 和可选的 [Manim Community](https://github.com/ManimCommunity/manim)。Python、FFmpeg、TeX 和 Blender 可执行文件不随应用包提供。
- 教学示例浏览使用 [3b1b/videos](https://github.com/3b1b/videos) 的公开目录元数据。离线索引只含用于导航和版本匹配的目录记录。外部源码和素材各有许可条件，项目许可不涵盖用户自行导入的内容。

重新分发前请核对实际随附的组件、素材、许可文本和对应源码要求。
