// Keep native actions on the same renderer command path as toolbar shortcuts.
function createMacMenu({ shell, send }) {
  const action = (label, command, accelerator) => ({
    label,
    id: command,
    ...(accelerator ? { accelerator } : {}),
    click: () => send(command),
  });
  const separator = { type: 'separator' };
  return [
    { label: 'Manim Studio', submenu: [
      { label: '关于 Manim Studio', role: 'about' },
      separator,
      action('设置…', 'settings', 'Command+,'),
      action('快捷键设置…', 'openShortcuts'),
      separator,
      { label: '服务', role: 'services' },
      separator,
      { label: '隐藏 Manim Studio', role: 'hide' },
      { label: '隐藏其他应用', role: 'hideOthers' },
      { label: '显示全部', role: 'unhide' },
      separator,
      { label: '退出 Manim Studio', role: 'quit' },
    ] },
    { label: '文件', submenu: [
      action('新建项目…', 'newProject', 'Command+N'),
      action('打开项目列表', 'openProjects'),
      separator,
      action('保存场景', 'save'),
      action('导入 GeoGebra 文件…', 'importGgb'),
      action('打开项目文件夹', 'openFolder'),
      separator,
      action('导出动画…', 'export'),
      separator,
      { label: '关闭窗口', role: 'close' },
    ] },
    { label: '编辑', submenu: [
      action('撤销', 'undo'), action('重做', 'redo'), separator,
      { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' },
      { label: '粘贴', role: 'paste' }, { label: '全选', role: 'selectAll' },
      separator,
      { label: '语音', submenu: [
        { label: '开始朗读', role: 'startSpeaking' },
        { label: '停止朗读', role: 'stopSpeaking' },
      ] },
    ] },
    { label: '视图', submenu: [
      action('显示 / 隐藏时间线', 'toggleTimeline'),
      action('显示 / 隐藏运行日志', 'toggleConsole'),
      action('专注预览', 'focusPreview'), separator,
      action('实际大小', 'resetZoom', 'Command+0'),
      action('放大', 'zoomIn', 'Command+Plus'), action('缩小', 'zoomOut', 'Command+-'),
      separator,
      { label: '进入 / 退出全屏', role: 'togglefullscreen' },
    ] },
    { label: '动画', submenu: [
      action('播放 / 暂停', 'playPause'),
      action('从播放头实时预览', 'startPreview'),
      action('停止预览', 'stopPreview'),
      action('专注实时预览', 'focusPreview'), separator,
      action('插入变换关键帧', 'insertKeyframe'),
    ] },
    { label: '窗口', role: 'windowMenu', submenu: [
      { label: '最小化', role: 'minimize' },
      { label: '缩放窗口', role: 'zoom' }, separator,
      { label: '前置全部窗口', role: 'front' },
    ] },
    { label: '帮助', role: 'help', submenu: [
      action('快捷键设置…', 'openShortcuts'),
      { label: 'ManimGL 使用文档', click: () => shell.openExternal('https://3b1b.github.io/manim/') },
    ] },
  ];
}
module.exports = { createMacMenu };
