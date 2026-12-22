'use strict';
/**
 * 「一句话 → 成片」的 Manim Community (CE) 管线，供 Manim Studio 内调用。
 *
 * 与 studio 现有链路的关系（务必区分，勿混用）：
 *  - studio 现有渲染/AI 校验走自带 runtime 的 **ManimGL 1.7.2**（manimlib），
 *    进程环境由 main.cjs 的 runtimeEnvironment() 构造。
 *  - 本模块走**独立安装的 Manim CE**（本机实测 0.21.0），必须用 CE 自己的解释器，
 *    不能套用 runtimeEnvironment()（那会指向 ManimGL 的 site-packages）。
 *
 * CE 侧三条硬性环境要求（本机实测，写错会直接失败）：
 *  1. PATH 里必须有 ffmpeg/ffprobe —— CE CLI 会直接调用它们，只有 PyAV 不够。
 *  2. PATH 里必须有 latex/dvisvgm —— MathTex 走 LaTeX 出图。
 *  3. 画质、媒体目录等由命令行参数给出；CE 0.21 **没有** `--min_duration` 之类的时长开关。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const QUALITY_FLAG = { ql: '-ql', qm: '-qm', qh: '-qh', qk: '-qk' };
const QUALITY_DIR = { ql: '480p15', qm: '720p30', qh: '1080p60', qk: '2160p60' };

/** CE 安装位置的候选来源：显式传入 → 环境变量 → 本机约定路径。 */
function candidateRoots(explicit) {
  const roots = [];
  if (explicit) roots.push(explicit);
  if (process.env.MANIM_CE_ROOT) roots.push(process.env.MANIM_CE_ROOT);
  roots.push(path.join('D:', 'AI', 'Clients', 'Manim-CE'));
  return [...new Set(roots.filter(Boolean))];
}

function pythonFor(root) {
  return process.platform === 'win32'
    ? path.join(root, 'venv', 'Scripts', 'python.exe')
    : path.join(root, 'venv', 'bin', 'python');
}

function firstExisting(paths) {
  for (const candidate of paths) if (candidate && fs.existsSync(candidate)) return candidate;
  return null;
}

/**
 * 体检：报告 CE 环境是否可用，不做任何隐式安装。
 * tools.ffmpegDir / tools.texBin 由调用方（main.cjs）传入应用自带位置，
 * 避免在本模块里硬编码其他项目的目录。
 */
function detect(explicitRoot, tools = {}) {
  const report = {
    ok: false,
    root: null,
    python: null,
    ffmpegDir: tools.ffmpegDir || null,
    texBin: tools.texBin || null,
    missing: [],
  };

  for (const root of candidateRoots(explicitRoot)) {
    const python = pythonFor(root);
    if (fs.existsSync(python)) {
      report.root = root;
      report.python = python;
      break;
    }
  }

  // 应用自带 tools 优先；其次从 PATH 里找（locate 由调用方完成）。
  if (!report.ffmpegDir && tools.ffmpeg) report.ffmpegDir = path.dirname(tools.ffmpeg);
  if (!report.texBin && tools.latexBin) report.texBin = tools.latexBin;

  if (!report.root) report.missing.push('CE 解释器');
  if (!report.ffmpegDir) report.missing.push('ffmpeg');
  if (!report.texBin) report.missing.push('latex（MathTex 需要）');
  report.ok = report.missing.length === 0;
  return report;
}

/** 构造子进程环境：在 studio 进程环境基础上补 PATH（CE 要自己找 ffmpeg/latex）。 */
function buildEnvironment(report, extra = {}) {
  const env = { ...process.env, ...extra };
  const additions = [report.ffmpegDir, report.texBin].filter(Boolean);
  env.PATH = [...additions, env.PATH || ''].filter(Boolean).join(path.delimiter);
  env.PYTHONUTF8 = '1';
  env.PYTHONDONTWRITEBYTECODE = '1';
  return env;
}

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env: options.env,
      cwd: options.cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const limit = 400000;
    child.stdout.on('data', (chunk) => { if (stdout.length < limit) stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { if (stderr.length < limit) stderr += chunk.toString(); });
    child.on('error', (error) => resolve({ code: -1, stdout, stderr: stderr + String(error.message) }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    if (options.signal) {
      const kill = () => child.kill();
      if (options.signal.aborted) kill();
      else options.signal.addEventListener('abort', kill, { once: true });
    }
  });
}

/**
 * 渲染一个 CE 场景。
 *
 * tailHold：收尾保持秒数。CE 没有 CLI 时长开关，改为写入环境变量
 * MANIM_CE_TAIL_HOLD，由场景里的 `self.wait(tail_hold())` 读取。
 * 因此场景需按模板写这一行，否则画面长度不跟随旁白（会在合成阶段被检出）。
 */
async function render(options) {
  const report = options.report;
  if (!report || !report.ok) throw new Error('CE 环境不可用：' + (report?.missing || []).join('、'));

  const sceneFile = path.resolve(options.sceneFile);
  if (!fs.existsSync(sceneFile)) throw new Error('场景文件不存在：' + sceneFile);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(options.sceneClass || ''))) {
    throw new Error('场景类名不合法：' + options.sceneClass);
  }

  const quality = QUALITY_FLAG[options.quality] ? options.quality : 'qh';
  const mediaDir = path.resolve(options.mediaDir || path.join(path.dirname(sceneFile), 'media'));
  const args = [
    '-m', 'manim', QUALITY_FLAG[quality], '--disable_caching',
    '--media_dir', mediaDir, sceneFile, options.sceneClass,
  ];

  const env = buildEnvironment(report, {
    ...(options.minDuration > 0 ? { MANIM_CE_TAIL_HOLD: Number(options.minDuration).toFixed(3) } : {}),
    ...(options.env || {}),
  });

  const started = Date.now();
  const result = await run(report.python, args, { env, cwd: path.dirname(sceneFile), signal: options.signal });
  const elapsed = (Date.now() - started) / 1000;

  if (result.code !== 0) {
    const tail = (result.stdout + '\n' + result.stderr).trim().split(/\r?\n/).slice(-14).join('\n');
    const error = new Error('CE 渲染失败（退出码 ' + result.code + '）：\n' + tail);
    error.log = tail;
    throw error;
  }

  const expected = path.join(mediaDir, 'videos', path.basename(sceneFile, '.py'), QUALITY_DIR[quality], options.sceneClass + '.mp4');
  const video = fs.existsSync(expected) ? expected : findNewest(mediaDir, options.sceneClass + '.mp4');
  if (!video) throw new Error('渲染完成但未找到输出文件：' + expected);

  return { video, minutes: elapsed, quality: QUALITY_DIR[quality], mediaDir, log: (result.stdout || '').trim().split(/\r?\n/).slice(-6).join('\n') };
}

function findNewest(root, fileName) {
  let found = null;
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name === fileName) {
        const stamp = fs.statSync(full).mtimeMs;
        if (!found || stamp > found.stamp) found = { full, stamp };
      }
    }
  }
  return found ? found.full : null;
}

/** 用 ffprobe 读媒体时长（秒）；失败返回 0。 */
async function probeDuration(report, mediaPath) {
  const ffprobe = firstExisting([
    report.ffmpegDir ? path.join(report.ffmpegDir, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe') : null,
  ]);
  if (!ffprobe) return 0;
  const result = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mediaPath],
    { env: buildEnvironment(report) });
  const value = parseFloat((result.stdout || '').trim());
  return Number.isFinite(value) ? value : 0;
}

module.exports = { detect, render, probeDuration, buildEnvironment, QUALITY_FLAG, QUALITY_DIR, candidateRoots };
