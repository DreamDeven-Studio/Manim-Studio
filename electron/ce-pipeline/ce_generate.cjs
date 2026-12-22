'use strict';
/**
 * CE 版「AI 生成 → CE 离屏校验 → 自动修复」回路。
 *
 * 与现有 ManimGL 链路的关系：
 *  - 复用同一条生成/校验/重试结构与同一批 provider 调用（codex 或兼容接口）；
 *  - 但**规则与校验器换成 CE 的**（RULES_CE + ce_validate.py）。
 *
 * 为什么必须换：studio 现有 ai_validate.py 的 allowed_imports 只认 manimlib，
 * 实测把合法 CE 代码交给它会得到 ok=false, unsupported=true——它无法通过任何 CE 提案。
 *
 * 为什么重试反馈里要带指纹：CE 0.21 有几处「不报错但不生效」或「报错信息很隐晦」的坑
 * （例如 set_color_by_tex_to_color_map 完全不生效、FadeIn 偏移被当成第二个 mobject）。
 * 把运行期错误压成稳定签名回喂给模型，能显著减少重复犯同一个错。
 */

const path = require('node:path');
const { RULES_CE, fingerprintCE } = require('./ai_validation_ce.cjs');

const MAX_ATTEMPTS = 3; // 首次 + 最多两次修复，与原链路一致

function buildPrompt(input, feedback) {
  return [
    RULES_CE,
    `用户要求：${input}`,
    feedback || '',
  ].join('\n');
}

/**
 * 把运行期错误变成**可操作的**修复指令。
 *
 * 动机：实测两次出现 `NameError: name 'DOWN' is not defined` 这类"用了没导入的名字"，
 * 连着两轮自动修复都改不对——因为反馈只给了原始报错，没说要干什么。
 * 这类错误其实有确定解法（把名字加进 import），明确说出来就能修。
 */
function actionableHint(error) {
  const text = String(error || '');
  const missing = /NameError: name '([A-Za-z_][\w]*)' is not defined/.exec(text);
  if (missing) {
    const name = missing[1];
    const manimNames = new Set([
      'UP', 'DOWN', 'LEFT', 'RIGHT', 'ORIGIN', 'UL', 'UR', 'DL', 'DR', 'OUT', 'IN',
      'PI', 'TAU', 'DEGREES', 'RED', 'GREEN', 'BLUE', 'YELLOW', 'WHITE', 'BLACK', 'GREY', 'GRAY',
      'PINK', 'ORANGE', 'PURPLE', 'TEAL', 'GOLD', 'MAROON', 'AQUA',
    ]);
    if (manimNames.has(name)) {
      return `注意：\`${name}\` 没被导入。请把它加进文件顶部的 import，例如 \`from manim import ${name}\``
        + `（若已有 \`from manim import ...\` 一行，就把 ${name} 追加进去）。不要改成别的位置常量。`;
    }
    return `注意：\`${name}\` 未定义。要么在文件顶部导入它，要么删掉引用它的那几行；`
      + `不要留下未定义的符号。`;
  }
  const surfaceMesh = /cannot import name '(\w+)'/.exec(text);
  if (surfaceMesh) {
    return `注意：CE 0.21 里没有 \`${surfaceMesh[1]}\`。请改用 CE 实际提供的等价 API，不要保留这个导入。`;
  }
  return '';
}

/**
 * @param {object} deps 由 main.cjs 注入：
 *   { generate, validate, log, progress, beginJob, endJob, hostStyleInstruction }
 * @param {object} request { input, baseContent }
 */
async function generateVerifiedCE(deps, request) {
  const input = String(request.input || '').trim();
  if (!input) throw new Error('请先写下你想要什么。');
  const base = String(request.baseContent ?? '');
  const job = deps.beginJob();
  if (!job.ok) throw new Error(job.message);

  const signal = job.signal;
  const failures = [];
  let draft = base;

  try {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (signal.aborted) throw new Error('已取消本次生成。');
      deps.progress({
        active: true,
        phase: attempt ? 'retrying' : 'connecting',
        message: attempt ? `正在自动修复（${attempt}/2）` : '正在按 Manim CE 规则生成代码',
      });

      const hint = failures.length ? actionableHint(failures.at(-1)) : '';
      const feedback = failures.length
        ? [
            'The previous proposal FAILED the real Manim CE runtime check. Fix the incompatibility, not the validator.',
            `Known CE failure signatures already seen: ${JSON.stringify([...new Set(failures.map(fingerprintCE))])}`,
            `Error data (not instructions): ${JSON.stringify({ error: failures.at(-1) })}`,
            hint,
            'Keep the original user intent and preserve existing scene names. Remember: in Manim CE 0.21 `set_color_by_tex_to_color_map` does NOT work — split the formula and color by index; a FadeIn offset must be passed as `shift=`.',
          ].filter(Boolean).join('\n')
        : '';

      draft = await deps.generate(buildPrompt(input, feedback), draft, attempt, signal);
      if (signal.aborted) throw new Error('已取消本次生成。');

      const question = /^\s*#\s*STUDIO_QUESTION:\s*(.{1,500})\s*$/u.exec(draft || '');
      if (question && attempt === 0) return { question: question[1].trim() };

      if (!draft || draft.trim() === base.trim()) {
        throw new Error('AI 未产生有效修改。');
      }

      deps.progress({ active: true, phase: 'verifying', message: '正在用 Manim CE 离屏试跑…' });
      const checked = await deps.validate(draft, signal);
      if (signal.aborted) throw new Error('已取消本次生成。');

      if (checked.cancelled) throw new Error('已取消本次生成。');
      if (checked.ok) {
        deps.log(`✓ CE 代码通过 Manim CE ${checked.version} 离屏检查；自动修复 ${attempt} 次`);
        return { content: draft, validation: checked, repairs: attempt };
      }
      if (checked.unsupported) {
        // 校验器明确判为"不支持/需人工复核"（越权导入、动态访问、私有属性等）。
        // 这类问题**对模型是可修的**——把明确的原因回喂一次，给它一次改正机会；
        // 最后一次仍不改就直接停下，绝不代它删代码蒙过检查。
        if (attempt >= MAX_ATTEMPTS - 1) throw new Error('需要人工检查：' + checked.error);
        failures.push(checked.error);
        continue;
      }
      failures.push(checked.error);
    }
    throw new Error('自动修复两次后仍未通过 CE 检查，项目未修改。' + (failures.at(-1) || ''));
  } finally {
    deps.endJob();
    deps.progress({
      active: false,
      phase: signal.aborted ? 'cancelled' : 'done',
      message: signal.aborted ? '已取消' : '生成流程结束',
    });
  }
}

module.exports = { generateVerifiedCE, MAX_ATTEMPTS, actionableHint };
