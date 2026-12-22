const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cameraBlocks = source => source.match(/^[ \t]*# studio-camera:start[^\n]*\n[\s\S]*?^[ \t]*# studio-camera:end[^\n]*(?:\n|$)/gm) || [];
const defined = (source, name) => /^[A-Za-z_]\w*$/.test(name) && new RegExp(`^[ \\t]*${name}\\s*=`, 'm').test(source);
function captureManualEdits(projectDir, source) {
  const files = {};
  const names = new Set();
  for (const name of ['object-keyframes.json', 'base-transforms.json']) {
    const file = path.join(projectDir, '.studio', name);
    const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    files[name] = raw;
    if (raw !== null) {
      const data = JSON.parse(raw);
      for (const key of Object.keys(data.objects || {})) if (defined(source, key)) names.add(key);
    }
  }
  return { projectDir: path.resolve(projectDir), filesHash: digest(files), objectNames: [...names].sort(), cameraBlocks: cameraBlocks(source) };
}
function validateManualEdits(baseline, proposed) {
  const removed = baseline.objectNames.filter(name => !defined(proposed, name));
  if (removed.length) return `AI 修改移除或重命名了已有手动变换/关键帧的对象：${removed.join('、')}。请保留这些对象名称后重新生成。`;
  if (baseline.cameraBlocks.length && JSON.stringify(cameraBlocks(proposed)) !== JSON.stringify(baseline.cameraBlocks)) return 'AI 修改改变了手动摄影机轨道。请保留现有机位，或先在时间线中调整摄影机。';
  return null;
}
function validateManualBaseline(baseline, projectDir, source) {
  if (!baseline || path.resolve(projectDir) !== baseline.projectDir) return '项目已经改变，请在当前项目重新生成 AI 提案。';
  if (captureManualEdits(projectDir, source).filesHash !== baseline.filesHash) return '生成提案后，物体变换或关键帧已被修改。已保留手动编辑，请重新生成提案。';
  return null;
}
function manualEditPrompt(baseline) {
  return ['Preserve existing scene class names, unrelated user code, object variable names, and all studio-managed comments and camera blocks.',
    'The user edits object transforms/keyframes in sidecar files; do not rename their bound objects or bake another transform over them.',
    `Objects with manual transforms or keyframes: ${baseline.objectNames.join(', ') || '(none)'}.`,
    'Implement only the requested change. Use named top-level objects in construct for new editable geometry. Do not run the scene, access the network, execute shell commands, or modify files other than the proposed scene.py.'].join('\n');
}
module.exports = { captureManualEdits, validateManualEdits, validateManualBaseline, manualEditPrompt };
