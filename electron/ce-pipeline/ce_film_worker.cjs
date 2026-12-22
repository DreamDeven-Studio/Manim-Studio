'use strict';
/**
 * 把 CE 管线接到 Manim Studio 的 IPC 上。
 *
 * 采用依赖注入：main.cjs 把 log / progress / 项目路径 / 工具定位能力传进来，
 * 本模块不 require main.cjs，也不复制它的内部函数（避免形成第二套真相）。
 *
 * 通道：
 *  - studio:ce-film-inspect：只读体检，报告 CE 与旁白环境是否可用。
 *  - studio:ce-film-run：跑完整条链（旁白 → 画面 → 合成），通过 studio:ce-film-progress 回报进度。
 *  - studio:ce-film-generate-code / -cancel-generate：按 CE 规则生成代码（自动修复，只给结果不写文件）。
 *  - studio:ce-film-load-settings / -save-settings：按项目记住旁白等设置，便于重复出片。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ceRuntime = require('./ce_runtime.cjs');
const ceNarration = require('./ce_narration.cjs');
const ceFilm = require('./ce_film.cjs');
const { generateVerifiedCE } = require('./ce_generate.cjs');
const { RULES_CE } = require('./ai_validation_ce.cjs');

/** 一次只允许一个出片任务（CE 渲染与 TTS 都很吃 GPU，不做并发）。 */
let activeJob = null;

/** CE 生成任务：与出片任务分开，但同样一次只允许一个。 */
let activeGeneration = null;

function resolveTools(deps) {
  const ffmpeg = deps.locate('ffmpeg');
  const ffprobe = deps.locate('ffprobe');
  const latexBin = deps.locateLatexBin();
  return {
    ffmpeg: ffmpeg && fs.existsSync(ffmpeg) ? ffmpeg : null,
    ffprobe: ffprobe && fs.existsSync(ffprobe) ? ffprobe : null,
    ffmpegDir: ffmpeg ? path.dirname(ffmpeg) : null,
    texBin: latexBin && fs.existsSync(latexBin) ? latexBin : null,
    latexBin: latexBin && fs.existsSync(latexBin) ? latexBin : null,
  };
}

function inspect(deps) {
  const tools = resolveTools(deps);
  const ce = ceRuntime.detect(deps.ceRoot, tools);
  const narration = ceNarration.detect(deps.qwenRoot, deps.qwenSource);
  return {
    ok: ce.ok && narration.ok,
    ce,
    narration,
    tools: { ffmpeg: tools.ffmpeg, ffprobe: tools.ffprobe, latexBin: tools.latexBin },
  };
}

/** 把旁白切成句子：一行一句最稳；没有换行时按中文句末标点切，切不开就整段作为一句。 */
function splitNarration(input) {
  const raw = String(input || '').trim();
  if (!raw) return [];
  const byLine = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (byLine.length > 1) return byLine;
  const byPunctuation = raw
    .split(/(?<=[。！？!?；;])\s*/u)
    .map((line) => line.trim())
    .filter(Boolean);
  return byPunctuation.length > 1 ? byPunctuation : [raw];
}

/**
 * 生成唯一输出名（带时间戳），避免撞上官方 engine.synthesize() 的“不覆盖”保护。
 */
function uniqueName(prefix) {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  return `${prefix}-${stamp}`;
}

/**
 * 跑完整条链。
 * @param {object} deps main.cjs 注入：{ log, progress, locate, locateLatexBin, projectPath, ceRoot, qwenRoot, qwenSource, outDir }
 * @param {object} request 渲染层传入：{ sceneFile?, sceneClass, narration, name, quality?, reference?, freezeTail? }
 */
async function run(deps, request) {
  if (activeJob) throw new Error('已有一个出片任务正在进行，请等待或取消。');

  const sceneFile = path.resolve(request.sceneFile || path.join(deps.projectPath(), 'scene.py'));
  const sceneClass = String(request.sceneClass || '').trim();
  const narration = String(request.narration || '').trim();
  const name = String(request.name || '').trim() || 'CE成片';
  if (!sceneClass) throw new Error('请填写场景类名（scene.py 里的 class 名）。');
  if (!narration) throw new Error('请填写旁白文字。');
  if (!fs.existsSync(sceneFile)) throw new Error('场景文件不存在：' + sceneFile);

  const job = { startedAt: Date.now() };
  activeJob = job;
  const progress = (phase, message) => deps.progress({ active: true, phase, message });

  try {
    const tools = resolveTools(deps);
    const ce = ceRuntime.detect(deps.ceRoot, tools);
    if (!ce.ok) throw new Error('Manim CE 环境不可用：' + ce.missing.join('、'));
    const narrationEnv = ceNarration.detect(deps.qwenRoot, deps.qwenSource);
    if (!narrationEnv.ok) throw new Error('旁白环境不可用：' + narrationEnv.missing.join('、'));

    progress('ce-narration', '正在生成旁白（本机音色，一次加载模型）…');
    const lines = splitNarration(narration);
    deps.log(`[CE 成片] 生成旁白：${lines.length} 句（首句：${lines[0].slice(0, 20)}…）`);
    const voice = await ceNarration.synthesize({
      report: narrationEnv,
      lines,
      outputName: uniqueName('studio-ce'),
      reference: request.reference || undefined,
      gap: Number(request.gap) >= 0 ? Number(request.gap) : undefined,
    });
    deps.log(`[CE 成片] 旁白 ${voice.duration.toFixed(2)}s（${voice.lines} 句，用时 ${voice.seconds.toFixed(1)}s）`);
    progress('ce-render', `正在渲染画面（目标 ${voice.duration.toFixed(1)}s）…`);

    const mediaDir = path.join(path.dirname(sceneFile), 'media');
    const quality = ['ql', 'qm', 'qh', 'qk'].includes(request.quality) ? request.quality : 'qh';
    let rendered = await ceRuntime.render({ report: ce, sceneFile, sceneClass, quality, mediaDir });
    const natural = await ceRuntime.probeDuration(ce, rendered.video);

    let tailHold = 0;
    if (natural > 0 && voice.duration > natural + 0.05) {
      tailHold = Number((voice.duration - natural).toFixed(3));
      deps.log(`[CE 成片] 画面自然 ${natural.toFixed(2)}s < 旁白 ${voice.duration.toFixed(2)}s，注入收尾保持 ${tailHold}s 并重渲`);
      rendered = await ceRuntime.render({ report: ce, sceneFile, sceneClass, quality, mediaDir, minDuration: tailHold });
    }
    const screen = await ceRuntime.probeDuration(ce, rendered.video);
    deps.log(`[CE 成片] 画面 ${screen.toFixed(2)}s（自然 ${natural.toFixed(2)}s）`);

    progress('ce-compose', '正在合成成片…');
    const outDir = deps.outDir ? deps.outDir() : path.join(os.homedir(), 'Videos', 'Manim-Studio-CE');
    const outPath = ceFilm.nextOutputPath(outDir, name);
    const film = await ceFilm.compose({
      tools: { ffmpeg: tools.ffmpeg, ffprobe: tools.ffprobe },
      video: rendered.video,
      audio: voice.path,
      outPath,
      subtitleText: narration,
      segments: voice.segments,
      freezeTail: request.freezeTail !== false,
    });

    deps.log(`[CE 成片] 完成：${film.video}（${film.duration.toFixed(2)}s，字幕 ${film.subtitleCues} 条${film.srtBurnedIn ? '，已烧录' : '，外挂'}）`);
    return {
      ok: true,
      film,
      voice: { path: voice.path, duration: voice.duration, reference: voice.reference, lines: voice.lines, segments: voice.segments },
      screen: { path: rendered.video, duration: screen, natural, tailHold, quality: rendered.quality },
      elapsedSeconds: Number(((Date.now() - job.startedAt) / 1000).toFixed(1)),
    };
  } finally {
    if (activeJob === job) activeJob = undefined;
    deps.progress({ active: false, phase: 'done', message: '出片任务结束' });
  }
}

/**
 * CE 版 AI 生成：走 studio 现有 provider（codex 或兼容接口），
 * 但用 CE 规则与 CE 校验器，并自动修复最多两次。
 *
 * 与 ManimGL 链路的关键差别：
 *  - 代码里的 instruct 覆盖 callCodexProposal 中硬编码的 ManimGL 指令；
 *  - 校验用 CE 自己的解释器与 ce_validate.py（现有 ai_validate.py 只认 manimlib，
 *    实测会把合法 CE 代码判为 unsupported）；
 *  - PATH 里补上 ffmpeg 与 MiKTeX（CE 渲染与 MathTex 需要）。
 */
async function generateCode(deps, request) {
  if (activeGeneration) throw new Error('已有一个 CE 生成任务正在进行，请先取消或等待完成。');

  const tools = resolveTools(deps);
  const ce = ceRuntime.detect(deps.ceRoot, tools);
  if (!ce.ok) throw new Error('Manim CE 环境不可用：' + ce.missing.join('、'));
  const provider = typeof deps.aiProvider === 'function' ? deps.aiProvider() : null;
  if (provider === 'codex' && !deps.locateCodex()) throw new Error('没有检测到本机 Codex，请检查 AI 设置。');
  if (!deps.callCodexProposal && !deps.callCompatibleProvider) throw new Error('内核未提供生成入口。');

  // 两种 provider 都必须换掉硬编码的引擎指令，否则生成的是 manimlib 代码、必然过不了 CE 校验。
  const rulesHeader = RULES_CE.split('\n')[0];
  const codexInstruction = `${rulesHeader}\nYou are generating code for the Manim CE pipeline inside Manim Studio.`;
  const ceSystemPrompt = [
    'You are the coding agent inside Manim Studio, working on the Manim CE (Community Edition) pipeline.',
    'Return the complete scene.py inside one Python code fence, or a single # STUDIO_QUESTION: comment if you need clarification.',
    'Preserve existing scene class names and unrelated user edits. Use Manim Community APIs — NOT manimlib.',
    'The full CE rule set is supplied in the user message; follow it exactly.',
  ].join(' ');

  const job = { controller: new AbortController(), startedAt: Date.now() };
  activeGeneration = job;
  const signal = job.controller.signal;

  try {
    const result = await generateVerifiedCE({
      log: deps.log,
      progress: deps.progress,
      beginJob: () => {
        if (signal.aborted) return { ok: false, message: '已取消本次生成。' };
        return { ok: true, signal };
      },
      endJob: () => { if (activeGeneration === job) activeGeneration = undefined; },
      generate: async (prompt, current, attempt) => {
        const raw = provider === 'codex'
          ? await deps.callCodexProposal(prompt, deps.locateCodex(), current, `ce-${Date.now()}-${attempt}`, { instruction: codexInstruction })
          : await deps.callCompatibleProvider(prompt, deps.aiConfig(), current, { systemPrompt: ceSystemPrompt });
        return deps.extractPython(raw);
      },
      validate: (content, signal) => deps.validate({
        python: ce.python,
        script: deps.ceValidateScript(),
        packages: deps.cePythonPath ? deps.cePythonPath() : '',
        env: ceRuntime.buildEnvironment(ce),
        content,
        signal,
        timeout: 60000, // CE 首次导入比 ManimGL 慢，30 秒不够
      }),
    }, { input: request?.input, baseContent: request?.baseContent });
    return { ok: true, ...result };
  } finally {
    if (activeGeneration === job) activeGeneration = undefined;
  }
}

function cancelGeneration() {
  if (!activeGeneration) return { ok: false, message: '当前没有正在进行的 CE 生成任务。' };
  activeGeneration.controller.abort();
  return { ok: true, message: '已取消 CE 生成与检查' };
}

/**
 * 按项目保存/读取成片设置（旁白、场景类、作品名、画质）。
 *
 * 为什么需要：旁白只在输入框里，关掉软件就没了，没法"重复出片"——
 * 每次都要重新敲一遍同样的旁白。存在项目自己的 .studio/ce-film.json 里，
 * 与 studio 既有的 .studio/ 用法一致；只写这一个文件，不动 scene.py。
 */
function settingsFile(deps) {
  return path.join(deps.projectPath(), '.studio', 'ce-film.json');
}

function loadSettings(deps) {
  try {
    const raw = fs.readFileSync(settingsFile(deps), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ok: true,
      narration: typeof parsed.narration === 'string' ? parsed.narration : '',
      sceneClass: typeof parsed.sceneClass === 'string' ? parsed.sceneClass : '',
      name: typeof parsed.name === 'string' ? parsed.name : '',
      quality: ['ql', 'qm', 'qh', 'qk'].includes(parsed.quality) ? parsed.quality : '',
      gap: Number.isFinite(parsed.gap) ? parsed.gap : undefined,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
    };
  } catch {
    // 没有文件或文件损坏都返回空设置，不报错——首次使用属正常情况。
    return { ok: true, narration: '', sceneClass: '', name: '', quality: '', savedAt: '' };
  }
}

function saveSettings(deps, request) {
  const file = settingsFile(deps);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const payload = {
    narration: String(request?.narration || ''),
    sceneClass: String(request?.sceneClass || ''),
    name: String(request?.name || ''),
    quality: ['ql', 'qm', 'qh', 'qk'].includes(request?.quality) ? request.quality : 'qh',
    savedAt: new Date().toISOString(),
  };
  if (Number.isFinite(request?.gap)) payload.gap = Number(request.gap);
  fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
  return { ok: true, file, savedAt: payload.savedAt };
}

/** 在 main.cjs 里注册 CE 管线用到的通道。 */
function register(handleStudio, deps) {
  handleStudio('studio:ce-film-inspect', () => inspect(deps));
  handleStudio('studio:ce-film-run', (_event, request) => run(deps, request || {}));
  handleStudio('studio:ce-film-generate-code', (_event, request) => generateCode(deps, request || {}));
  handleStudio('studio:ce-film-cancel-generate', () => cancelGeneration());
  handleStudio('studio:ce-film-load-settings', () => loadSettings(deps));
  handleStudio('studio:ce-film-save-settings', (_event, request) => saveSettings(deps, request || {}));
}

module.exports = { register, inspect, run, generateCode, cancelGeneration, splitNarration, loadSettings, saveSettings };
