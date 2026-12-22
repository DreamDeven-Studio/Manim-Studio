# 第三方组件

- public/fonts 中的得意黑 Smiley Sans 按 [SIL Open Font License 1.1](public/fonts/OFL-SmileySans.txt) 发布，保留原版权和许可证。
- Electron、React、Vite、Monaco Editor 等由包管理器安装，版本见 pnpm-lock.yaml。scripts/prepare-editor.cjs 在构建时将已安装的 Monaco 编辑器、许可证及第三方声明放入 public/monaco。该目录由构建生成。
- Python 依赖由 scripts/setup-mac-runtime.py 在本地环境中安装，包括 [ManimGL](https://github.com/3b1b/manim)。FFmpeg、TeX 和 Blender 由使用者单独准备。
- 外部项目导入功能可能访问第三方资源。本仓库没有授予这些资源的使用权。导入、改编或发布前请核对各自的版权声明。

本仓库发布源文件。重新分发构建产物时，应核对实际打包的各组件及相应许可、版权通知、对应源码提供等义务。
