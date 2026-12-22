'use strict';
// No credentials in scene files, configuration, the renderer after closing Settings,
// or the Python subprocess environment. Credentials are bound to the exact endpoint.
function endpoint(value) {
  let u;
  try { u=new URL(String(value).trim()); } catch { throw Error('请输入完整的 HTTPS 接口地址。'); }
  if (u.protocol!=='https:' || u.username || u.password || u.search || u.hash || u.href.includes('?') || u.href.includes('#')) {
    throw Error('请使用 HTTPS 接口地址，不要在地址里放入密钥或参数。');
  }
  return u.href.replace(/\/+$/,'');
}
function configuration(incoming) {
  const model=String(incoming.model||'').trim();
  if(!model || model.length>160 || /[\u0000-\u001f\u007f]/.test(model)) throw Error('请检查模型名称。');
  return {provider:'openai-compatible',model,baseUrl:endpoint(incoming.baseUrl),apiKeyEncrypted:''};
}
const deepseek='https://api.deepseek.com';
function defaultModel(config) {
  return [deepseek,deepseek+'/v1'].includes(String(config.baseUrl).replace(/\/+$/,'')) &&
    ['deepseek-v4-flash','deepseek-chat'].includes(config.model) ? 'deepseek-flash' : config.model;
}
function session() {
  let server='',token='',revision=0;
  function configure(incoming) {
    const next=configuration(incoming);
    revision++;
    const supplied=String(incoming.apiKey||'').trim();
    if(supplied && !/^[!-~]{1,4096}$/.test(supplied))throw Error('请检查 API Key。');
    token=incoming.clearKey?'':supplied||(server===next.baseUrl?token:'');
    server=next.baseUrl;
    return next;
  }
  const configured=config=>Boolean(token&&server===endpoint(config.baseUrl));
  async function propose({config,input,base,ask,send,signal}) {
    if (!configured(config)) throw Error('请先在设置的「动画助手」中填写本次使用的 API Key。');
    const {screenText}=require('./store_content.cjs');
    screenText(input);
    screenText(base);
    const dest=server, startRevision=revision;
    const yes=await ask({type:'question',title:'动画助手',message:'将本次内容发送给 '+new URL(dest).host+'？',
      detail:'接收接口：'+dest+'\n模型：'+config.model+'\n将发送本次需求和本轮对话、当前场景全部代码、受保护对象名，使用 API Key 鉴权。服务商可能保留内容并计费。请先移除代码中的隐私信息。提案经你审阅后才会写入工程。',buttons:['取消','仅发送这一次'],defaultId:0,cancelId:0,noLink:true});
    if(yes.response!==1 || signal.aborted)throw Error('已取消，未发送。');
    if(revision!==startRevision||server!==dest||!token)throw Error('接口设置已变更，请重试。');
    const draft=await send(input,config,base,{sessionKey:token,signal});
    if(signal.aborted || revision!==startRevision)throw Error('已取消生成或接口设置已更改。');
    if(!draft || draft.length>1000000 || draft.trim()===base.trim())throw Error('没有可审阅的修改。');
    const q=/^\s*# STUDIO_QUESTION:\s*(.{1,500})\s*$/.exec(draft);
    return q?{question:q[1]}:draft;
  }
  // Only query the official model catalog. Never send prompts or project data here.
  async function checkDeepSeek(incoming,request=global.fetch) {
    const {baseUrl,model}=configuration(incoming);
    if(![deepseek,deepseek+'/v1'].includes(baseUrl))throw Error('仅支持验证 DeepSeek 官方接口。');
    const key=String(incoming.apiKey||'').trim()||(server===baseUrl?token:'');
    if(!/^[!-~]{1,4096}$/.test(key))throw Error('请填写有效的 API Key。');
    const result=await request(baseUrl+'/models',{method:'GET',redirect:'error',
      headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(12000)});
    if([401,403].includes(result.status))return {ok:false,message:'验证失败，请检查密钥和访问权限。'};
    if(!result.ok)return {ok:false,message:'暂时无法验证，HTTP '+result.status+'。'};
    const json=await result.json();
    if(!Array.isArray(json?.data))return {ok:false,message:'未收到模型列表，请稍后重试。'};
    return json.data.some(item=>item?.id===model)
      ? {ok:true,message:'密钥有效，已找到所选模型。'}
      : {ok:false,message:'密钥有效，列表中没有该模型。'};
  }
  return {configure,configured,propose,checkDeepSeek};
}
module.exports={session,configuration,endpoint,defaultModel};
