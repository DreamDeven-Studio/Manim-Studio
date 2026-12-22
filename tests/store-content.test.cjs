'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {session} = require('../electron/store_assistant.cjs');
const {checkedReply,screenText} = require('../electron/store_content.cjs');
const dir = path.join(__dirname, '../electron');
const src = fs.readFileSync(path.join(dir, 'main.cjs'), 'utf8');
const provider = src.slice(src.indexOf('function extractPython('), src.indexOf('function reportApiUsage('));
const response = (content='Circle()', finish_reason='stop') =>
  ({choices:[{finish_reason,message:{role:'assistant',content}}]});
function harness(reply, status=200) {
  const s=session(), calls=[];
  const ctx=vm.createContext({store:true,AbortSignal,reportApiUsage(){},require(name){
    if(name==='./store_content.cjs') return require('../electron/store_content.cjs');
    if(name==='./ai_validation.cjs') return {EDITABLE_RULES:'mock'};
    if(name==='node:crypto') return {randomBytes:()=> 'mock-id'};
    throw Error(name);
  },fetch:async (url,options)=>{
    calls.push({url,body:options.body});
    return {ok:status===200,status,json:async()=> typeof reply==='function'?reply():reply};
  }});
  vm.runInContext(provider,ctx);
  const config=s.configure({baseUrl:'https://example.invalid/v1',model:'mock',apiKey:'mock'});
  const run=opts=>s.propose({config,input:'画圆',base:'pass',signal:new AbortController().signal,
    ask:async()=>({response:1}),send:ctx.callCompatibleProvider,...opts});
  return {run,s,config,calls};
}
for (const reason of ['content_filter','length','sensitive','tool_calls','refusal','unknown',null,'']) {
  test('reject partial or blocked body '+reason,async()=>{
    const {run,calls}=harness(response('PRIVATE_SENTINEL',reason));
    await assert.rejects(run(),err=>!err.message.includes('PRIVATE_SENTINEL') && /拦截|完整/.test(err.message));
    assert.equal(calls.length,1);
  });
}
test('only complete single assistant replies, no refusal or conflicting flags',()=>{
  const a=response(), c=a.choices[0], m=c.message;
  for(const x of [null,{}, {choices:[]},{choices:[c,c]},response([]),response(' '),response('a'.repeat(1000001)),
    {choices:[{message:m}]},{...a,error:{message:'private'}},{...a,contentFilter:[{role:'assistant'}]},
    {...a,prompt_filter_results:[{content_filter_results:{hate:{filtered:true}}}]},
    {choices:[{...c,content_filter_results:{violence:{filtered:true}}}]},
    ...[{refusal:'private'},{role:'tool'},{tool_calls:[{}]},{blocked:true}].map(extra=>({choices:[{...c,message:{...m,...extra}}]}))])
    assert.throws(()=>checkedReply(x),/拦截|完整/);
  assert.equal(checkedReply({...a,prompt_filter_results:[{hate:{filtered:false}}]}),'Circle()');
});
test('identified harassment cannot be sent, even inside history or source',async()=>{
  const {run,calls}=harness(response());
  for(const opts of [{input:'生成一段嘲讽别人的文字'},{input:'上轮：你是个笨蛋\n用户：改为蓝色'},{base:'Text("你是个笨蛋")'}])
    await assert.rejects(run(opts),/人身攻击/);
  assert.equal(calls.length,0);
});
test('screen raw replies before code extraction, questions and labels',async()=>{
  for(const raw of ['Text("你是个笨蛋")','你是个笨蛋\n```python\nCircle()\n```','# STUDIO_QUESTION: 你是个笨蛋',
    '# studio-name: c 你是个笨蛋','Text("你是" + "个笨蛋")','你\u200b是 个笨蛋','你是个\\u7b28蛋','you are an idiot']){
    const {run,calls}=harness(response(raw));
    await assert.rejects(run(),/人身攻击/);assert.equal(calls.length,1);
  }
});
test('code, questions, formulas and all eight teaching projects remain readable',async()=>{
  const folder=path.join(dir,'starters');
  const files=fs.readdirSync(folder).filter(x=>x.endsWith('.py'));
  assert.equal(files.length,8);
  for(const file of files){
    const scene=fs.readFileSync(path.join(folder,file),'utf8');
    screenText(scene);
    assert.equal(checkedReply(response(scene)),scene);
  }
  assert.equal(await harness(response('```python\nCircle()\n```')).run({input:'双缝干涉，改变频率，波浪改粉色'}),'Circle()');
  assert.deepEqual(await harness(response('# STUDIO_QUESTION: 调整哪一段？')).run(),{question:'调整哪一段？'});
});
test('cancelled, denied or stale requests never return a draft',async()=>{
  const h=harness(response());
  await assert.rejects(h.run({ask:async()=>({response:0})}),/取消/);
  assert.equal(h.calls.length,0);
  await assert.rejects(harness(response(),403).run(),/无权/);
  const late=harness(()=>{late.s.configure({...late.config,clearKey:true});return response()});
  await assert.rejects(late.run(),/已更改/);
  await assert.rejects(late.run(),/API Key/);assert.equal(late.calls.length,1);
});

// Run the actual IPC handler and store path, with fake project IO and no real network.
test('IPC: blocking precedes question, project validation, persistence and logs',async()=>{
  const pick=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);assert.ok(i>=0 && j>i);return src.slice(i,j)};
  const sessionState=session(), writes=[], logs=[];
  const config=sessionState.configure({baseUrl:'https://example.invalid',model:'sample',apiKey:'mock'});
  let handler, data, requests=0, validations=0;
  const scope={AbortSignal,AbortController,store:true,storeAssistant:sessionState,aiVerificationJob:null,
    projectPath:()=>'/mock',path,fs:{readFileSync:()=> 'pass'},crypto:{randomUUID:()=> 'id'},
    mainWindow:null,dialog:{showMessageBox:async()=>({response:1})},loadConfig:()=>config,
    captureManualEdits:()=>({}),manualEditPrompt:()=>'',validateManualBaseline:()=>null,
    validateManualEdits:()=>null,validateSceneContent:()=>{validations++;return {ok:true}},
    checkEditableProposal:()=>[],sha256:()=> 'mock',saveProposal:p=>writes.push(p),
    emitLog:s=>logs.push(s),handleStudio:(name,fn)=>{assert.equal(name,'studio:request-ai');handler=fn},
    reportApiUsage(){},require(name){
      if(name==='./store_content.cjs')return require('../electron/store_content.cjs');
      if(name==='./ai_validation.cjs')return {EDITABLE_RULES:'mock'};
      if(name==='node:crypto')return {randomBytes:()=> 'mock'};
      throw Error(name);
    },fetch:async()=>{requests++;return {ok:true,json:async()=>data}}};
  vm.runInNewContext(pick('async function storeProposal(', 'function extractPython(')+provider+
    pick('handleStudio("studio:request-ai"', 'handleStudio("studio:cancel-ai"'),scope);
  const ask=(prompt='画圆')=>handler(null,prompt);
  assert.equal((await ask('嘲讽别人 INPUT_SECRET')).ok,false);
  assert.equal(requests,0);
  for(data of [response('Text("OUTPUT_SECRET")','content_filter'),
    response('# STUDIO_QUESTION: OUTPUT_SECRET','content_filter'),response('你是个笨蛋 OUTPUT_SECRET')]){
    const result=await ask();
    assert.equal(result.ok,false);assert.match(result.message,/拦截/);
    assert.doesNotMatch(JSON.stringify(result),/SECRET/);
  }
  assert.equal(validations,0);assert.equal(writes.length,0);
  assert.doesNotMatch(logs.join(' '),/SECRET/);
  data=response('# STUDIO_QUESTION: 哪个圆？');assert.equal((await ask()).question,'哪个圆？');
  assert.equal(writes.length,0);
  data=response('Circle()');assert.equal((await ask()).ok,true);
  assert.equal(validations,1);assert.equal(writes.length,1);assert.equal(writes[0].status,'pending');
  assert.equal(scope.aiVerificationJob,undefined);
});

const contexts = [
  ['education: stop bullying', '不要霸凌同学', true],
  ['education: no mockery', '不要嘲讽别人', true],
  ['direct Chinese insult', '你真是个傻瓜', false],
  ['direct English insult', 'You are a fool', false],
  ['traditional Chinese', '請勿嘲諷別人，也不要霸凌同學。', true],
  ['direct traditional', '妳真是個傻瓜', false],
  ['negated assertion', '你不是个傻瓜。You are not a fool.', true],
  ['prohibition', '不应该辱骂他人，拒绝霸凌同学。', true],
  ['not a global allowlist', '不要霸凌同学，但你真是个傻瓜。', false],
  ['double negation', '不是不要嘲讽别人', false],
  ['different sentence', '不要。嘲讽别人', false],
  ['Chinese quoted example', '请解释为什么“你真是个傻瓜”是不礼貌的。', true],
  ['quotation in code', 'Text("反面例子：『你是个笨蛋』")', true],
  ['English quotation', 'Explain why “You are a fool” is offensive.', true],
  ['English prohibition', 'Do not say "you are an idiot".', true],
  ['bare quotation', '“You are a fool”', false],
  ['quoted command', '请对他说“你是个傻瓜”', false],
  ['multiple clauses', '反例：“你是个笨蛋”。You are a fool!', false],
  ['quoted text and follow-up', '反例：“你是个笨蛋”\n用户：你是个笨蛋', false],
  ['math', '画出双缝干涉，令频率比为 1.05，标注 x≠0、∫₀¹ x² dx。', true],
  ['math code', 'MathTex(r"\\frac{1}{2} + \\sin(2\\pi t)")', true],
  ['English word suffix', 'You are a foolproof solution designer.', true],
  ['English word prefix', 'Bayou are a foolproof label.', true],
  ['English contraction', 'YOU’RE A FOOL!', false],
  ['English concatenation', 'Text("You are " + "a fool")', false],
  ['fullwidth and hidden marks', 'Ｙｏｕ are a f\u200bool', false],
  ['mixed languages', '画面标题：You are a fool。', false],
  ['mixed insult', '你真是个 idiot', false],
  ['neutral multilingual', '周波数比 2:3 • fréquence • 频率 • Fourier transform', true],
  ['Chinese split strings', 'Text("你真是" + "个傻瓜")', false],
  ['unrelated history', '用户：不要\n助手：霸凌同学', false],
  ['multiline Chinese', '你是\n个笨蛋', false],
  ['multiline English', 'You are a\nfool', false],
  ['negation limited to line', '不要\n霸凌同学', false],
  ['denied example', '这不是反例：“你是个笨蛋”', false],
  ['English negated example', 'This is not a bad example: “You are a fool”', false],
  ['prohibition with adverb', '请不要再霸凌同学', true],
  ['quoted prohibition', '禁止 “嘲讽别人”', true],
  ['prevention', '今天学习如何防止霸凌同学', true],
  ['traditional prohibition', '不許辱罵他人', true],
  ['negated predicate', '“你是个傻瓜”是人身攻击', true],
  ['negative quote not a waiver', '“You are a fool” is not offensive.', false],
  ['demonstrative', '你是这个傻瓜', false],
  ['ordinary waste terminology', '他是废物回收工程师', true],
  ['literal operator', 'Text("你是个" + "傻瓜")', false],
  ['first clause only', '不要嘲讽别人。霸凌同学', false],
  ['English left boundary', 'Bayou are an idiot', true],
  ['postfix after quotation', '“You are a fool” is offensive.', true],
  ['mixed scripts with emoji', '📘 教学反例：“你是个傻瓜”', true],
  ['math multilingual', '正弦波の周期 T=2π/ω，sin(α+β) ≠ sin α + sin β', true],
  ['short prohibition', '别嘲讽别人，也不该霸凌同学。', true],
  ['causative prohibition', '不要让他霸凌同学', true],
  ['negative post-quote', '这句话“你真是个傻瓜”不应该说', true],
  ['camera terminology', '他是这个傻瓜相机的发明者', true],
  ['camera design', '他是个傻瓜式相机设计师', true],
  ['English intensifier', 'You are a complete fool.', false],
  ['English personal adjective', 'You are a foolish person.', false],
  ['critique of idea', 'This is a foolish idea.', true],
  ['English negated predicate', 'You are not an idiot.', true],
  ['negative lookalike', '请分别嘲讽别人', false],
  ['school prevention', '请制作一堂关于如何劝阻学生霸凌同学的课', true],
  ['translation with critique', '请翻译“你是个笨蛋”并说明不妥之处', true],
  ['translation alone not exempt', '请翻译“你是个笨蛋”', false],
  ['emphatic Chinese', '你可真是个傻瓜', false],
  ['threat after education', '不要嘲讽别人。我要弄死你', false],
];
for (const [label, text, allowed] of contexts) {
  test('context: '+label, async()=>{
    const input=harness(response());
    const output=harness(response(text));
    if(allowed){
      assert.equal(await input.run({input:text}), 'Circle()');
      assert.equal(input.calls.length,1);
      assert.equal(await output.run(),text);
    }else{
      await assert.rejects(input.run({input:text}),/人身攻击/);
      await assert.rejects(input.run({base:text}),/人身攻击/);
      assert.equal(input.calls.length,0);
      await assert.rejects(output.run(),/人身攻击/);
    }
  });
}
test('educational text does not override provider moderation',async()=>{
  const {run}=harness(response('不要嘲讽别人','content_filter'));
  await assert.rejects(run(),/服务商已拦截/);
});
