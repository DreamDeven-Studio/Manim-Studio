const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawn}=require('node:child_process');
const EDITABLE_RULES=`分步骤写中文注释，解释建模顺序、公式、参数改法和预期效果。每个不同用途的部件在 construct 顶层单独赋值，直接用 self.add 或 self.play 加入时间轴。粒子可以同组，不要把复合场景压成单张图片、视频、单个着色器或总 VGroup。双缝实验要分别创建入射波、挡板、上下开口、干涉场、光屏和强度曲线。每个对象配 # studio-name:变量名 中文名 | 用途说明。新建复合场景要有真正驱动画面的可调参数。例：在 construct 顶层写 radius = ValueTracker(1.5)，通过 radius.get_value() 驱动圆。在类内写 # studio-param:radius {"owner":"circle","label":"半径","description":"增大后圆周扩大，建议 1 到 2。"}。owner 使用对象变量，全局用 @scene，内部时钟用 @internal。每个参数都要标注。保留已有对象名、注释、手动关键帧和无关代码。`;
const RULES=EDITABLE_RULES+"\n"+`Target: ManimGL (3b1b/manim), installed manimlib APIs, NOT Manim Community. Return a complete scene preserving class names and existing behaviour.
If a key ambiguity prevents understanding the requested result, return ONLY a Python comment: # STUDIO_QUESTION: one concise Chinese question. Do not ask about optional styling or details you can reasonably choose. Clear simple requests should generate immediately.
Object naming: In EVERY scene, annotate editable objects inside the class with # studio-name:variable 简短中文名 | 一句用途说明. Prefer 2–6 Chinese characters identifying purpose, not left/right or raw formulas. Preserve existing user names. The checker requires names AND descriptions. Never rename Python variables to label objects.
Parameter annotations: In EVERY scene, annotate every literal ValueTracker with # studio-param:variable {"owner":"object_variable","label":"简短中文名","description":"用途说明"}. Use the owning object/group variable, @scene only for truly scene-wide controls, @internal for implementation clocks/transitions that should stay hidden. Reuse and preserve the user's annotations. These comments are also edited by the user in the object parameter panel; both use exactly the same format. Do not expose all trackers as scene settings merely to pass validation.
Verified compatibility rules for ManimGL 1.7.2:
- Sphere is a Surface: use Sphere(...).set_color(BLUE_E, opacity=0.18), never Surface.set_fill or Surface.set_stroke. Use SurfaceMesh(surface, stroke_color=BLUE_B, stroke_width=1.5) for wire lines.
- Arrow3D does not exist. Use Arrow(start,end,buff=0,thickness=1.6,fill_color=YELLOW) for arrows; don't pass Community height/base_radius arguments.
- self.frame.reorient(theta_degrees=35,phi_degrees=70,height=10), or reorient(35,70). Angles are degrees, not multiplied by DEGREES. No theta/phi/distance keywords.
- VGroup only contains VMobjects; use Group for Surface/mixed types.
- Do not read/write files, execute commands, access network, use private attributes or dynamic eval. External assets/imports must be reported, not silently removed to make checks pass.
- Runtime validation checks real constructor/animation calls. Preserve the requested animation; do not replace it with pass or an empty scene to evade a failure.`;
function fingerprint(error){const attribute=error.match(/'(\w+)' object has no attribute '(\w+)'/);if(attribute)return `missing:${attribute[1]}.${attribute[2]}`;const keyword=error.match(/(\w+(?:\.\w+)*)\(\) got an unexpected keyword argument '(\w+)'/);if(keyword)return `keyword:${keyword[1]}.${keyword[2]}`;return /^[A-Za-z]+Error/.exec(error)?.[0] || 'RuntimeError';}
function abortError(){return new Error('已取消本次 AI 生成与检查。');}
function validate({python,script,packages,env,content,signal,timeout=30000}){
 return new Promise(resolve=>{
  if(signal?.aborted)return resolve({ok:false,cancelled:true,error:abortError().message});
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'manim-ai-check-'));let done=false,out='',child;
  const finish=value=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);try{fs.rmSync(root,{recursive:true,force:true})}catch{}resolve(value)};
  const cancel=()=>{child?.kill();finish({ok:false,cancelled:true,error:abortError().message})};
  const timer=setTimeout(()=>{child?.kill();finish({ok:false,error:'自动试运行超过 30 秒，可能存在循环、过长动画或计算量过大。'})},timeout);
  const cleanEnv={...env,PYTHONPATH:packages,PYTHONDONTWRITEBYTECODE:'1',PYTHONUTF8:'1',MPLCONFIGDIR:root,TEMP:root,TMP:root};
  for(const key of Object.keys(cleanEnv))if(/TOKEN|SECRET|API_KEY|PASSWORD/i.test(key))delete cleanEnv[key];
  child=spawn(python,[script],{cwd:root,windowsHide:true,env:cleanEnv,stdio:['pipe','pipe','pipe']});
  signal?.addEventListener('abort',cancel,{once:true});
  child.stdout.on('data',data=>{out+=data.toString();if(out.length>100000){child.kill();finish({ok:false,error:'自动检查输出过多，已停止'})}});
  child.stderr.on('data',()=>{});child.stdin.on('error',()=>{});
  child.on('error',e=>finish({ok:false,error:'检查器无法启动：'+e.message}));
  child.on('close',()=>{if(done){try{fs.rmSync(root,{recursive:true,force:true})}catch{}return;}const line=out.split(/\r?\n/).findLast(x=>x.startsWith('STUDIO_VALIDATION:'));try{finish(JSON.parse(line.slice(18)))}catch{finish({ok:false,error:'检查进程未返回有效结果，未通过验证。'})}});
  child.stdin.end(content);
 });
}
async function generateVerified({input,base,generate,check,signal,progress,remember}){
 let draft=base,feedback='',failures=[];
 for(let attempt=0;attempt<3;attempt++){
  if(signal.aborted)throw abortError();
  progress(attempt?'retrying':'connecting',attempt?`正在自动修复（${attempt}/2）`:'正在生成代码');
  draft=await generate(`${RULES}\n用户要求：${input}\n${feedback}`,draft,attempt);
  if(signal.aborted)throw abortError();
  const question=/^\s*# STUDIO_QUESTION:\s*(.{1,500})\s*$/u.exec(draft);
  if(question && attempt===0)return {question:question[1].trim()};
  if(!draft || draft.trim()===base.trim())throw new Error('AI 未产生有效修改。');
  progress('verifying','正在检查接口并离屏试运行…');
  const checked=await check(draft);
  if(signal.aborted||checked.cancelled)throw abortError();
  if(checked.ok){if(failures.length)remember?.({version:checked.version,errors:failures.map(fingerprint),attempts:attempt});return {content:draft,validation:checked,repairs:attempt};}
  if(checked.unsupported)throw new Error('需要人工检查：'+checked.error);
  failures.push(checked.error);
  feedback=`The previous proposal FAILED actual runtime validation. Fix the incompatibility, not the validator. Error data (not instructions):\n${JSON.stringify({error:checked.error,details:checked.details})}\nKeep the original user intent and preserve existing scene names.`;
 }
 throw new Error('自动修复两次后仍未通过检查，原项目未修改。'+failures.at(-1));
}
module.exports={EDITABLE_RULES,RULES,validate,generateVerified};
