'use strict';
/**
 * CE 管线的真实自测：能直接 `node ce_selftest.cjs` 跑，不依赖 Electron。
 *
 * 它验证的是**模块本身**（detect / render / compose）在真实环境里能出片，
 * 而不是模拟桩。因此需要本机已装 Manim CE 与 Qwen3-TTS。
 *
 * 用法：
 *   node ce_selftest.cjs --scene <场景.py> --class <类名> --narration "旁白文字"
 *   node ce_selftest.cjs --detect-only      # 只体检，不渲染
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ceRuntime = require('./ce_runtime.cjs');
const ceNarration = require('./ce_narration.cjs');
const ceFilm = require('./ce_film.cjs');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const name = key.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) out[name] = true;
    else { out[name] = next; i++; }
  }
  return out;
}

function fail(message) { console.error('FAIL ' + message); process.exitCode = 1; }
function pass(message) { console.log('PASS ' + message); }

/** 找出 studio 自带的 ffmpeg / MiKTeX：自测时用本机已确认的位置。 */
function defaultTools() {
  const ffmpegDir = path.join('D:', 'AI', 'Projects', 'Source Code [源码]', 'Media [影音创作]', 'JingXun [镜寻]', 'runtime', 'tools');
  const texBin = path.join('D:', 'System', 'Software', 'Creator', 'Design', 'Manim-Studio', 'resources', 'runtime', 'tex', 'texmfs', 'install', 'miktex', 'bin', 'x64');
  return {
    ffmpegDir: fs.existsSync(ffmpegDir) ? ffmpegDir : null,
    texBin: fs.existsSync(texBin) ? texBin : null,
    ffmpeg: fs.existsSync(path.join(ffmpegDir, 'ffmpeg.exe')) ? path.join(ffmpegDir, 'ffmpeg.exe') : null,
    ffprobe: fs.existsSync(path.join(ffmpegDir, 'ffprobe.exe')) ? path.join(ffmpegDir, 'ffprobe.exe') : null,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const tools = defaultTools();

  console.log('=== 体检 ===');
  const ce = ceRuntime.detect(args.ceRoot, { ffmpegDir: tools.ffmpegDir, texBin: tools.texBin });
  console.log('CE       :', JSON.stringify({ ok: ce.ok, root: ce.root, missing: ce.missing }));
  if (!ce.ok) fail('CE 环境不完整，停止');
  else pass('CE 环境可用');

  const tts = ceNarration.detect(args.qwenRoot);
  console.log('旁白     :', JSON.stringify({ ok: tts.ok, root: tts.root, missing: tts.missing }));
  if (!tts.ok) fail('旁白环境不完整，停止');
  else pass('旁白环境可用');

  if (args['detect-only']) return;
  if (!ce.ok || !tts.ok) return;

  const sceneFile = args.scene && path.resolve(args.scene);
  const sceneClass = args.class;
  const narration = args.narration;
  if (!sceneFile || !fs.existsSync(sceneFile)) { fail('缺少 --scene 或文件不存在'); return; }
  if (!sceneClass) { fail('缺少 --class'); return; }
  if (!narration) { fail('缺少 --narration'); return; }

  console.log('\n=== 1/3 旁白（先定时长） ===');
  const mark = new Date();
  const stamp = `${mark.getFullYear()}${String(mark.getMonth() + 1).padStart(2, '0')}${String(mark.getDate()).padStart(2, '0')}-${String(mark.getHours()).padStart(2, '0')}${String(mark.getMinutes()).padStart(2, '0')}${String(mark.getSeconds()).padStart(2, '0')}`;
  const voice = await ceNarration.synthesize({ report: tts, text: narration, outputName: `selftest-${stamp}` });
  pass(`旁白 ${voice.duration.toFixed(2)}s → ${path.basename(voice.path)}（用时 ${voice.seconds.toFixed(1)}s）`);

  console.log('\n=== 2/3 画面（跟随旁白时长） ===');
  const mediaDir = path.join(path.dirname(sceneFile), 'media');
  let first = await ceRuntime.render({ report: ce, sceneFile, sceneClass, quality: args.quality || 'qh', mediaDir });
  const natural = await ceRuntime.probeDuration(ce, first.video);
  let video = first.video;
  let hold = 0;
  if (natural > 0 && voice.duration > natural + 0.05) {
    hold = Number((voice.duration - natural).toFixed(3));
    console.log(`      自然 ${natural.toFixed(2)}s < 旁白 ${voice.duration.toFixed(2)}s → 注入收尾保持 ${hold}s 并重渲`);
    video = (await ceRuntime.render({ report: ce, sceneFile, sceneClass, quality: args.quality || 'qh', mediaDir, minDuration: hold })).video;
  }
  const screen = await ceRuntime.probeDuration(ce, video);
  pass(`画面 ${screen.toFixed(2)}s（自然 ${natural.toFixed(2)}s，保持 ${hold}s）`);

  console.log('\n=== 3/3 合成 ===');
  const outDir = path.join(os.tmpdir(), 'manim-ce-selftest');
  const outPath = ceFilm.nextOutputPath(outDir, args.name || 'selftest');
  const film = await ceFilm.compose({
    tools: { ffmpeg: tools.ffmpeg, ffprobe: tools.ffprobe },
    video, audio: voice.path, outPath,
    subtitleText: narration,
    freezeTail: true,
  });
  pass(`成片 ${film.duration.toFixed(2)}s → ${film.video}`);
  console.log('      字幕:', film.srt, '（烧录:', film.srtBurnedIn, '）');
  console.log('      定格补足:', film.freezeTailApplied, ' 视频重编码:', film.videoReencoded);

  const checks = [
    [Math.abs(film.duration - Math.max(screen, voice.duration)) <= 0.15, '成片时长等于画面与旁白的较大者'],
    [film.srtBurnedIn === false, '字幕未烧录'],
    [film.videoReencoded === false, '未启用定格时视频流不被重编码'],
  ];
  console.log('\n=== 验收 ===');
  for (const [ok, label] of checks) ok ? pass(label) : fail(label);
  console.log('\n成片路径（可直接打开）:', film.video);
}

main().catch((error) => { fail(error.message); console.error(error.stack); });
