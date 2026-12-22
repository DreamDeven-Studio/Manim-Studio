'use strict';
// 核对最终试运行版 asar 里的前端产物是否含 CE 面板与本次修复。
// 用法：node verify-bundle.cjs <asar-lib> <app.asar> [css 文件名] [js 文件名]
const asar = require(process.argv[2]);
const archive = process.argv[3];
const wantCss = process.argv[4] || null;
const wantJs = process.argv[5] || null;

const raw = asar.listPackage(archive, { isPack: true });
const norm = raw.map((x) => x.replace(/^[^:]*:\s*/, '').replace(/\\/g, '/').replace(/^\/+/, ''));

const pick = (want, re, label) => {
  if (want) {
    const hit = norm.find((x) => x.endsWith(want));
    if (!hit) { console.error(`指定的 ${label} 不在包里：${want}`); process.exit(1); }
    return hit;
  }
  const all = norm.filter((x) => re.test(x));
  if (!all.length) { console.error(`包内没有 ${label}`); process.exit(1); }
  // 文件名带内容哈希，按哈希排序没有意义；这里列出全部让人判断，并默认取最后一个
  console.log(`包内有 ${all.length} 个 ${label}（历史 bundle 会被保留）：`);
  for (const p of all) console.log('   ', p);
  return all[all.length - 1];
};

const cssPath = pick(wantCss, /^dist\/assets\/index-.*\.css$/, 'CSS');
const jsPath = pick(wantJs, /^dist\/assets\/index-.*\.js$/, 'JS');

// extractFile 要的是 asar 内部原始路径分隔符（Windows 上是反斜杠）；
// 传正斜杠会报 "was not found in this archive"（实测）。
const toNative = (p) => p.replace(/\//g, '\\');
const css = asar.extractFile(archive, toNative(cssPath)).toString('utf8');
const js = asar.extractFile(archive, toNative(jsPath)).toString('utf8');
console.log('\n检查 CSS:', cssPath, (Buffer.byteLength(css) / 1024).toFixed(1), 'KB');
console.log('检查 JS :', jsPath, (Buffer.byteLength(js) / 1024).toFixed(1), 'KB');

const count = (text, needle) => text.split(needle).length - 1;
console.log('\n本次修复是否在包里：');
for (const needle of ['ce-film-panel', 'textarea.ce-narration', 'min-height:74px', '.prompt-footer>button.text-button']) {
  console.log('  ', needle.padEnd(36), count(css, needle), '次');
}
console.log('\n界面文案是否在包里：');
for (const needle of ['生成成片', '生成CE代码', '外挂字幕']) {
  console.log('  ', needle.padEnd(16), js.includes(needle) ? '在' : '缺失');
}
