# Manim Studio

在 Mac 上制作 Manim 动画。你可以先转动视角，记录两帧相机位置，再拖动时间轴查看镜头如何绕过积木。需要精确控制时，项目里的 Python 代码、对象和参数都可以继续编辑。

[官网](https://astereve.com/manim.html) · [许可证](LICENSE) · [第三方说明](THIRD_PARTY.md)

![三维积木与关键帧](public/starters/camera.png)

## 试着做一段动画

1. 打开积木示例。在预览区按住鼠标中键旋转，记录第一个相机关键帧。
2. 把播放头移到另一时刻，换一个角度，再记录关键帧。拖动关键帧可以改变运镜速度。
3. 打开双缝干涉或分形项目，在对象列表中查看组成部分。示例的 Python 源码在 [electron/starters](electron/starters)。
4. 本机预览后再导出。使用 Blender 交换工具时需单独准备 Blender，见 [转换脚本](scripts/manim-to-blender.py)。

## 从源码运行 macOS 版

本仓库是免费的 macOS 源码版，默认使用本地模式，无需注册应用账号。源码版与商店构建分开维护。这里不提供签名安装包、内置 Python 环境、Apple 商店服务或专用角色素材。依赖该角色的工具需要另备有权使用的资源。

准备 Node.js 22、pnpm 9.15.9、Python 3.11、FFmpeg、pkg-config 和 Pango。macOS 需要可用的 OpenGL 环境。排版 LaTeX 公式还需要能在命令行调用 latex 与 dvisvgm。请在仓库根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm run mac:setup
pnpm run build
pnpm start
```

安装依赖和首次创建 Python 虚拟环境需要网络。mac:setup 会在 .runtime 下创建环境，已有环境时会停止。修改界面时可运行 pnpm dev。运行 pnpm test 可检查示例、导出流程、渲染资源管理及其他模块。

## 安全和反馈

Manim 项目可以执行 Python 代码。只运行可信项目，先检查第三方代码和 AI 生成内容。使用可选 AI 功能时，你配置的服务可能接收提示词和相关项目内容，并按其规则收费。请勿提交密钥、个人资料或未获授权的资源。

问题反馈请附系统版本、复现步骤和已脱敏的日志。安全问题请联系 deven.astereve@outlook.com。

## 开源许可

Copyright © 2026 DreamDeven-Studio

项目自有代码和随附的自有示例、图形与界面组件按 GNU GPL 第 3 版或任何后续版本授权（GPL-3.0-or-later），不提供任何担保。第三方作品保留原许可。Manim Studio 是独立项目，与 ManimGL、Blender 官方团队无隶属关系。
