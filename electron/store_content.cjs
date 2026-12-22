'use strict';

// Local pattern check only. Keep the original punctuation for scope and word
// boundaries. Quotation marks alone (including Python literals) grant no exemption.
const closingQuote = new Map([['“','”'],['‘','’'],['「','」'],['『','』'],['"','"'],["'","'"]]);
const educationalLead = /(?:反面例子|反例|错误示范|錯誤示範|请勿说|不要说|不要說|(?:请|請)?(?:解释|解釋)(?:为什么|為什麼)?|\b(?:bad example|do not say|don['’]t say|explain why))\s*:?\s*$/iu;
const educationalTail = /^\s*(?:是(?:不礼貌|不禮貌|侮辱性|人身攻击|人身攻擊)|这句话不合适|不应(?:该)?说|不應(?:該)?說|is (?:offensive|an insult|hurtful|rude)\b)/iu;
const prohibition = /(?:不应该|不應該|不该|不該|别|別|不应|不應|不可以|不许|不許|不能|不要|不得|禁止|严禁|嚴禁|请勿|請勿|切勿|拒绝|拒絕|反对|反對|避免|防止|劝阻学生|勸阻學生)(?:再|继续|繼續|[让讓][他她人])?$/u;
const negatedLead = /(?:不|不是|并非|並非|无需|無需|别|別|没有|沒有|\bnot(?: a)?)$/iu;
const lineBreak = /[\r\n\u2028\u2029]/;

function localContext(text, start, end, action) {
  // Look only within this utterance. A prior line cannot exempt the next one.
  const before = text.slice(Math.max(0,start-80),start).split(lineBreak).at(-1).trimEnd();
  const after = text.slice(end,end+80).split(lineBreak,1)[0].trimStart();
  const close = closingQuote.get(before.at(-1));
  const quoted = close && after[0] === close;
  const prefix = quoted ? before.slice(0,-1).trimEnd() : before;
  if (action) {
    const tight = prefix.replace(/\s/g,'');
    const match = prohibition.exec(tight);
    if (match) {
      const prior = tight.slice(0,match.index);
      const wordEnding = /^[别別]/.test(match[0]) && /[分特个個识識]$/.test(prior);
      if (!wordEnding && !negatedLead.test(prior)) return true;
    }
  }
  if (!quoted) return false;
  if (/(?:翻译|翻譯)$/.test(prefix) && /^(?:并说明不妥之处|並說明不妥之處)/.test(after.slice(1).trimStart())) return true;
  const lead = educationalLead.exec(prefix);
  if (lead && !negatedLead.test(prefix.slice(0,lead.index).trimEnd())) return true;
  return educationalTail.test(after.slice(1));
}

const insult = '笨蛋|蠢货|蠢貨|白痴|废物(?!回收)|廢物(?!回收)|傻逼|傻瓜(?!式?相[机機])|idiot|moron|fool';
const attack = new RegExp([
  '(?<action>(?:嘲讽|嘲諷|辱骂|辱罵|羞辱|霸凌)(?:别人|別人|同学|同學|他人|某人))',
  '(?:你|妳|您|他|她)(?:们|們)?(?:就是|可?真是|是)?(?:个|個|一个|一個|这个|這個|an?)?(?:'+insult+')',
  '(?<english>you(?:are|re)(?:really)?(?:an?)?(?:complete|total|absolute)?(?:foolishperson|'+insult+'))',
  '(?:我要|我会|我會)(?:杀了|殺了|弄死)你'
].join('|'),'gi');

function screenText(text, incoming = false) {
  if (typeof text !== 'string') throw Error('动画助手收到无效文本。');
  const normalized = text.replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex,16)))
    .normalize('NFKC').replace(/\p{Cf}/gu,'').replace(/["']\s*\+\s*["']/g,'');
  // Preserve detection of attacks split across lines or Python literals.
  const compact = normalized.replace(/[\s\p{P}+]/gu,'');
  let offsets;
  for (const hit of compact.matchAll(attack)) {
    if (!offsets) {
      // Match indices use UTF-16 code units, even for text containing emoji.
      offsets = new Uint32Array(compact.length);
      let j=0;
      for (const part of normalized.matchAll(/[^\s\p{P}+]+/gu)) {
        for (let i=0;i<part[0].length;i++) offsets[j++]=part.index+i;
      }
    }
    const start=offsets[hit.index], end=offsets[hit.index+hit[0].length-1]+1;
    if (hit.groups.english && /[a-z]/i.test(normalized[start-1] || '')) continue;
    if (/[a-z]$/i.test(hit[0]) && /[a-z]/i.test(normalized[end] || '')) continue;
    if (localContext(normalized,start,end,hit.groups.action)) continue;
    throw Error(incoming ? '回复可能含有人身攻击，已拦截。请调整需求后重试。' :
      '需求或场景中可能含有人身攻击，请修改后再发送。');
  }
}

// Only inspect structured moderation metadata, never treat user code as flags.
function flagged(data, depth = 0) {
  if (depth > 12) return true;
  if (!data || typeof data !== 'object') return false;
  return Object.entries(data).some(([key, value]) => {
    if (/^(filtered|blocked|block_reason|blockReason|refusal|refused|error|flagged|content_filter|contentFilter|safety_blocked)$/i.test(key)) {
      if (Array.isArray(value)) return value.length !== 0;
      if (value && typeof value === 'object') return Object.keys(value).length !== 0;
      return ![null, false, '', 0].includes(value);
    }
    return flagged(value, depth + 1);
  });
}

function checkedReply(json) {
  const choices = json?.choices;
  const choice = Array.isArray(choices) && choices.length === 1 ? choices[0] : null;
  const message = choice?.message;
  if (flagged(json) || /^(content_filter|sensitive|safety|blocked|refusal)$/i.test(choice?.finish_reason)) {
    throw Error('服务商已拦截或拒绝本次生成，请调整需求后重试。');
  }
  if (choice?.finish_reason !== 'stop' || !message || Array.isArray(message) ||
      (message.role !== undefined && message.role !== 'assistant') ||
      message.function_call || message.tool_calls?.length ||
      typeof message.content !== 'string' || !message.content.trim() || message.content.length > 1000000) {
    throw Error('未收到完整的动画提案，请检查模型接口或重试。');
  }
  screenText(message.content, true);
  return message.content;
}

module.exports = {screenText, checkedReply};
