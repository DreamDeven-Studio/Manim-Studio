'use strict';
/**
 * 成片合成：CE 画面 + 旁白 wav → 带音轨的 MP4 + 外挂 SRT。
 *
 * 规则（来自 Deven 的明确要求与既有验收）：
 *  - **自录不烧录字幕**：只出外挂 SRT，不把字幕画进画面。
 *  - 视频流默认 `-c:v copy`，保住已渲染并验收过的画面；只有需要定格补足时才重编码。
 *  - 旁白比画面长时**默认报错**，不静默截断；确需补足时显式启用 freezeTail。
 *  - 输出已存在即拒绝，绝不覆盖历史成片。
 *
 * 音频链踩坑（已实测，勿改回）：
 *  - 不能用裸 `apad`：无时长上限，实测让 4 秒片子跑十几分钟不收敛。
 *    必须 `apad=whole_dur=<目标>` 并用 `-t` 兜住总时长。
 *  - 不用 `loudnorm`：流式两遍分析，短音频开销极大；TTS 电平本身稳定。
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function toolPath(dir, name) {
  if (!dir) return null;
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  const full = path.join(dir, file);
  return fs.existsSync(full) ? full : null;
}

function run(command, args, timeoutMs = 300000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('合成超时（' + timeoutMs + 'ms）')); }, timeoutMs);
    child.stdout.on('data', (c) => { stdout += c.toString(); });
    child.stderr.on('data', (c) => { stderr += c.toString(); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      code === 0 ? resolve({ stdout, stderr }) : reject(new Error('ffmpeg 失败（' + code + '）：\n' + stderr.trim().split(/\r?\n/).slice(-8).join('\n')));
    });
  });
}

function formatSrtTime(seconds) {
  const ms = Math.max(Math.round(seconds * 1000), 0);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
}

/** 生成 `YYYYMMDD-HHMMSS` 形式的时间戳（只保留数字，避免出现连续点号）。 */
function stamp() {
  const now = new Date();
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const time = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  return `${date}-${time}`;
}

/** 取旁白文件名里的作品名生成输出路径（不覆盖已有文件）。 */
function nextOutputPath(outDir, baseName) {
  fs.mkdirSync(outDir, { recursive: true });
  const safe = String(baseName || 'film').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/g, '').slice(0, 80) || 'film';
  const mark = stamp();
  let candidate = path.join(outDir, `${safe}-${mark}.mp4`);
  let index = 2;
  while (fs.existsSync(candidate)) candidate = path.join(outDir, `${safe}-${mark}-${index++}.mp4`);
  return candidate;
}

/**
 * 写外挂 SRT。segments（每句真实起止时间）优先；
 * 没有分段时退回单条覆盖整段旁白的 cue。
 * 字幕**始终不烧录**——这是 Deven 明确的要求。
 */
function writeSrt(srtPath, subtitleText, segments, fallbackDuration) {
  let body = '';
  if (Array.isArray(segments) && segments.length) {
    body = segments.map((segment, index) => {
      const start = Number(segment.start) || 0;
      const end = Number(segment.end) || start + (Number(segment.duration) || 0);
      const text = String(segment.text || '').trim();
      return `${index + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${text}\n`;
    }).join('\n');
  } else {
    const text = String(subtitleText || '').trim();
    if (!text) return null;
    body = `1\n${formatSrtTime(0)} --> ${formatSrtTime(fallbackDuration)}\n${text}\n`;
  }
  fs.writeFileSync(srtPath, body, 'utf8');
  return srtPath;
}

/**
 * 合成成片。
 * @returns {{video:string, srt:string, duration:number, screenDuration:number,
 *            narrationDuration:number, freezeTailApplied:boolean, videoReencoded:boolean,
 *            subtitleCues:number}}
 */
async function compose(options) {
  const { ffmpeg, ffprobe } = options.tools || {};
  if (!ffmpeg || !ffprobe) throw new Error('缺少 ffmpeg/ffprobe。');

  const video = path.resolve(options.video);
  const audio = path.resolve(options.audio);
  if (!fs.existsSync(video)) throw new Error('画面文件不存在：' + video);
  if (!fs.existsSync(audio)) throw new Error('旁白文件不存在：' + audio);

  const outPath = path.resolve(options.outPath);
  if (fs.existsSync(outPath)) throw new Error('拒绝覆盖已有成片：' + outPath);

  const screenDuration = await probe(ffprobe, video);
  const narrationDuration = await probe(ffprobe, audio);
  const freezeTail = Boolean(options.freezeTail);
  if (narrationDuration > screenDuration + 0.05 && !freezeTail) {
    throw new Error(
      `旁白(${narrationDuration.toFixed(2)}s)比画面(${screenDuration.toFixed(2)}s)长，直接合成会被截断；`
      + '请加长画面，或显式启用 freezeTail 把末帧定格补足（不要用 -shortest 掩盖）。');
  }

  const target = Math.max(screenDuration, narrationDuration);
  const needFreeze = freezeTail && narrationDuration > screenDuration + 0.05;
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', video, '-i', audio,
    '-map', '0:v:0', '-map', '1:a:0'];

  if (needFreeze) {
    args.push('-vf', `tpad=stop_mode=clone:stop_duration=${(target - screenDuration).toFixed(3)}`,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p');
  } else {
    args.push('-c:v', 'copy');
  }
  args.push('-af', `apad=whole_dur=${target.toFixed(3)}`, '-c:a', 'aac', '-b:a', '192k',
    '-t', target.toFixed(3), outPath);

  await run(ffmpeg, args);

  let srtPath = null;
  const segments = Array.isArray(options.segments) ? options.segments : null;
  const subtitleText = String(options.subtitleText || '').trim();
  if (segments?.length || subtitleText) {
    srtPath = writeSrt(outPath.replace(/\.mp4$/i, '.srt'), subtitleText, segments, narrationDuration);
  }

  return {
    video: outPath,
    srt: srtPath,
    duration: await probe(ffprobe, outPath),
    screenDuration,
    narrationDuration,
    freezeTailApplied: needFreeze,
    videoReencoded: needFreeze,
    srtBurnedIn: false,
    subtitleCues: segments?.length || (srtPath ? 1 : 0),
  };
}

async function probe(ffprobe, mediaPath) {
  const { stdout } = await run(ffprobe,
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mediaPath], 60000);
  const value = parseFloat((stdout || '').trim());
  return Number.isFinite(value) ? value : 0;
}

module.exports = { compose, nextOutputPath, formatSrtTime, toolPath, writeSrt };
