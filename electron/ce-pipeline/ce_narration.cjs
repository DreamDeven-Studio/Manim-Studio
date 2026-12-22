'use strict';
/**
 * 本机旁白（TTS）：复用已验收的 Qwen3-TTS 引擎，进程内合成，不启常驻服务。
 *
 * 为什么进程内：常驻 Gradio 服务会一直占显存，而本机常有其他在用任务；
 * 进程结束即释放模型与显存。已认可音色来自参考录音目录，**其文字稿必须来自
 * 同名 txt**，不做自动听写（ASR 结果不能替代人工确认的参考文字）。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const DEFAULT_REFERENCE = 'Deven声音参考.wav';

function candidateRoots(explicit) {
  const roots = [];
  if (explicit) roots.push(explicit);
  if (process.env.QWEN_TTS_ROOT) roots.push(process.env.QWEN_TTS_ROOT);
  roots.push(path.join('D:', 'AI', 'Clients', 'Qwen3-TTS'));
  return [...new Set(roots.filter(Boolean))];
}

/**
 * 源码根：本机 Qwen3-TTS 是「客户端（venv）与源码（local_setup）分离」的布局，
 * 客户端目录下没有 local_setup，代码在源码中心的 Speech\Qwen3-TTS。
 * 不能只按客户端根去找，否则会误判成“环境不可用”（实测踩过）。
 */
function sourceRoots(explicit) {
  const roots = [];
  if (explicit) roots.push(explicit);
  if (process.env.QWEN_TTS_SOURCE) roots.push(process.env.QWEN_TTS_SOURCE);
  roots.push(path.join('D:', 'AI', 'Projects', 'Source Code [源码]', 'Speech [语音处理]', 'Qwen3-TTS'));
  return [...new Set(roots.filter(Boolean))];
}

function pythonFor(root) {
  return process.platform === 'win32'
    ? path.join(root, 'venv', 'Scripts', 'python.exe')
    : path.join(root, 'venv', 'bin', 'python');
}

/** 参考录音目录（与 Qwen3-TTS 的 environment.py 约定一致）。 */
function referenceDir() {
  return path.join('D:', 'System', 'UserFiles', 'Music', '录音', 'Qwen3-TTS', '参考录音');
}

function detect(explicitRoot, explicitSource) {
  const report = {
    ok: false, root: null, source: null, python: null, engine: null,
    referenceDir: referenceDir(), reference: null, missing: [],
  };

  for (const root of candidateRoots(explicitRoot)) {
    const python = pythonFor(root);
    if (fs.existsSync(python)) { report.root = root; report.python = python; break; }
  }
  for (const source of sourceRoots(explicitSource)) {
    const engine = path.join(source, 'local_setup', 'engine.py');
    if (fs.existsSync(engine)) { report.source = source; report.engine = engine; break; }
  }

  const reference = path.join(report.referenceDir, DEFAULT_REFERENCE);
  report.reference = fs.existsSync(reference) ? reference : null;

  if (!report.python) report.missing.push('Qwen3-TTS 客户端 venv');
  if (!report.engine) report.missing.push('Qwen3-TTS 源码 local_setup/engine.py');
  if (!report.reference) report.missing.push('参考录音 ' + DEFAULT_REFERENCE);
  if (report.reference && !fs.existsSync(report.reference.replace(/\.wav$/i, '.txt'))) {
    report.missing.push('参考录音对应文字稿');
  }
  report.ok = report.missing.length === 0;
  return report;
}

/** 参考录音 + 其同名 txt 文字稿。文字稿缺失即报错，不自动听写。 */
function resolveReference(referenceName) {
  const name = referenceName || DEFAULT_REFERENCE;
  const audio = path.isAbsolute(name) ? name : path.join(referenceDir(), name);
  if (!fs.existsSync(audio)) throw new Error('参考录音不存在：' + audio);
  const transcriptFile = audio.replace(/\.wav$/i, '.txt');
  if (!fs.existsSync(transcriptFile)) {
    throw new Error('缺少参考录音对应的文字稿：' + transcriptFile + '（必须人工确认，不能自动听写）');
  }
  const transcript = fs.readFileSync(transcriptFile, 'utf8').trim();
  if (!transcript) throw new Error('参考文字稿为空：' + transcriptFile);
  return { audio, transcript };
}

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env: { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', ...(options.env || {}) },
      cwd: options.cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c.toString(); });
    child.stderr.on('data', (c) => { stderr += c.toString(); });
    child.on('error', (e) => resolve({ code: -1, stdout, stderr: stderr + e.message }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    if (options.signal) {
      const kill = () => child.kill();
      if (options.signal.aborted) kill();
      else options.signal.addEventListener('abort', kill, { once: true });
    }
  });
}

/**
 * 合成旁白。
 * - lines 为字符串数组（推荐）：走**批量模式**，一次加载模型逐句合成再拼接，
 *   并返回每句真实时长，供字幕切分。逐句起进程会重复加载 3.7GB 模型，实测不可用。
 * - text 为单个字符串：等价于 lines = [text]。
 *
 * 返回 { ok, path, duration, sampleRate, sha256, reference, segments, seconds }
 */
async function synthesize(options) {
  const report = options.report;
  if (!report || !report.ok) throw new Error('旁白环境不可用：' + (report?.missing || []).join('、'));

  const lines = Array.isArray(options.lines)
    ? options.lines.map((item) => String(item || '').trim()).filter(Boolean)
    : (String(options.text || '').trim() ? [String(options.text).trim()] : []);
  if (!lines.length) throw new Error('旁白文字为空。');

  const { audio } = resolveReference(options.reference);
  const script = options.script || path.join(__dirname, 'synthesize_voiceover.py');
  // 必须带 .wav 扩展名：soundfile 靠扩展名判断格式，缺了会抛
  // "No format specified and unable to get format from file extension"（实测踩过）。
  let outName = String(options.outputName || '').trim();
  if (!/\.wav$/i.test(outName)) outName += '.wav';
  if (!/^[\w\u4e00-\u9fa5.\-]{1,120}$/u.test(outName)) throw new Error('输出名不合法：' + outName);

  // 旁白文字走临时文件传递：长中文文本不适合放命令行，且 stdin 在此不可靠。
  const textFile = path.join(os.tmpdir(), `manim-ce-narration-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(textFile, JSON.stringify(lines), 'utf8');
  const args = [script, '--reference', audio, '--out', outName, '--batch-file', textFile,
    '--gap', String(Number(options.gap) >= 0 ? Number(options.gap) : 0.45)];
  const started = Date.now();
  let result;
  try {
    result = await run(report.python, args, { signal: options.signal, cwd: path.dirname(script) });
  } finally {
    try { fs.unlinkSync(textFile); } catch { /* 临时文件清理失败不影响结果 */ }
  }
  const elapsed = (Date.now() - started) / 1000;

  if (result.code !== 0) {
    const tail = (result.stdout + '\n' + result.stderr).trim().split(/\r?\n/).slice(-12).join('\n');
    throw new Error('旁白合成失败（退出码 ' + result.code + '）：\n' + tail);
  }

  let parsed = null;
  const line = result.stdout.split(/\r?\n/).reverse().find((row) => row.trim().startsWith('{'));
  if (line) { try { parsed = JSON.parse(line); } catch { /* 保留原始输出 */ } }
  if (!parsed || !parsed.path) throw new Error('旁白合成未返回有效结果：\n' + result.stdout.slice(-800));

  return {
    ok: true,
    path: parsed.path,
    duration: Number(parsed.duration) || 0,
    sampleRate: parsed.sample_rate || null,
    sha256: parsed.sha256 || null,
    reference: audio,
    segments: Array.isArray(parsed.segments) ? parsed.segments : [],
    lines: lines.length,
    seconds: elapsed,
  };
}

module.exports = { detect, synthesize, resolveReference, referenceDir, DEFAULT_REFERENCE };
