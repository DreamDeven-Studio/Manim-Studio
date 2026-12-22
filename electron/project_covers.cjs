const fs=require('fs'),path=require('path'),crypto=require('crypto'),{spawn}=require('child_process');
module.exports=function createCovers({projectPath,runFfmpeg,nativeImage,python,script,environment,busy,sceneNames}){
 const queue=new Set();let running=false,activeName=null,timer;
 const file=n=>path.join(projectPath(n),'.studio-preview/project-cover.png');
 const statusFile=n=>path.join(projectPath(n),'.studio-preview/cover-status.json');
 const read=p=>{try{return JSON.parse(fs.readFileSync(p,'utf8'))}catch{return null}};
 const signatures=new Map();
 // A stopped worker or unavailable runtime can recover. Retry once per
 // session, leaving invalid sources alone until the next edit.
 const retried=new Map();
 function shouldRetry(n,sig,status){
  if(!/封面渲染提前退出|封面渲染超时|Manim 运行环境不可用/.test(status.error)||retried.get(n)===sig)return false;
  retried.set(n,sig);
  return true;
 }
 const signature=n=>{const p=path.join(projectPath(n),'scene.py'),s=fs.statSync(p),key=s.mtimeMs+':'+s.size,old=signatures.get(n);if(old?.key===key)return old.value;const value=crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');signatures.set(n,{key,value});return value};
 function nonempty(p){try{const img=nativeImage.createFromPath(p);if(img.isEmpty())return false;const b=img.resize({width:64,height:36}).toBitmap();let min=255,max=0;for(let i=0;i<b.length;i+=4){const v=(b[i]+b[i+1]+b[i+2])/3;min=Math.min(min,v);max=Math.max(max,v)}return max-min>12}catch{return false}}
 function current(n,sig){return fs.existsSync(file(n))&&read(statusFile(n))?.signature===sig&&!read(statusFile(n))?.error}
 function accept(n,p,expected){try{const sig=signature(n);if(expected&&expected!==sig)return false;if(current(n,sig)||!nonempty(p))return false;fs.mkdirSync(path.dirname(file(n)),{recursive:true});const tmp=file(n)+'.'+crypto.randomUUID()+'.png';fs.copyFileSync(p,tmp);fs.renameSync(tmp,file(n));fs.writeFileSync(statusFile(n),JSON.stringify({signature:sig,at:new Date().toISOString()}));return true}catch{return false}}
 async function video(n,source){const sig=signature(n),tmp=file(n)+'.'+crypto.randomUUID()+'.png';fs.mkdirSync(path.dirname(tmp),{recursive:true});try{await runFfmpeg(['-i',source,'-vf','thumbnail=120,scale=960:-2','-frames:v','1',tmp]);if(!nonempty(tmp))throw Error('成片开头没有可用画面');accept(n,tmp,sig);return file(n)}finally{try{fs.unlinkSync(tmp)}catch{}}}
 function frame(n,time,output){return new Promise((resolve,reject)=>{
  const executable=python();if(!executable)return reject(Error('Manim 运行环境不可用'));
  const child=spawn(executable,[script()],{cwd:projectPath(n),env:environment(),windowsHide:true,stdio:['pipe','pipe','pipe']});let buffer='',done=false;
  const finish=(err)=>{if(done)return;done=true;clearTimeout(timeout);child.kill();err?reject(err):resolve()};
  const timeout=setTimeout(()=>finish(Error('封面渲染超时，原封面已保留')),45000);
  child.stdin.on('error',()=>{});child.stderr.on('data',()=>{});child.on('error',finish);child.on('exit',()=>finish(Error('封面渲染提前退出')));
  const names=sceneNames(fs.readFileSync(path.join(projectPath(n),'scene.py'),'utf8'));const selected=read(path.join(projectPath(n),'.studio/project.json'))?.sceneName;const scene=names.includes(selected)?selected:names[0];if(!scene){finish(Error('未找到可渲染场景'));return}
  child.stdout.on('data',chunk=>{buffer+=chunk.toString();const lines=buffer.split(/\r?\n/);buffer=lines.pop();for(const line of lines){let m;try{m=JSON.parse(line)}catch{continue}if(m.ready)child.stdin.write(JSON.stringify({id:1,project:projectPath(n),sceneFile:path.join(projectPath(n),'scene.py'),scene,time,mode:'draft',width:512,height:288,output})+'\n');else if(m.id===1)finish(m.ok?null:Error(m.message||'代码运行失败'))}});
 })}
 async function build(n){const sig=signature(n);if(current(n,sig))return;const dir=path.dirname(file(n));fs.mkdirSync(dir,{recursive:true});const tmp=path.join(dir,'cover-render.png');
  try{
   const modified=fs.statSync(path.join(projectPath(n),'scene.py')).mtimeMs;
   const history=read(path.join(projectPath(n),'.studio/exports.json'))||[];
   const exported=path.join(projectPath(n),'exports');
   const candidates=[...history.filter(e=>e.status==='completed').map(e=>e.file),...(fs.existsSync(exported)?fs.readdirSync(exported).map(p=>path.join(exported,p)):[])].filter(p=>p&&/\.(mp4|mkv|webm)$/i.test(p)&&fs.existsSync(p)&&fs.statSync(p).mtimeMs>=modified).sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs);
   for(const p of candidates.slice(0,2)){try{await video(n,p);if(current(n,sig))return}catch{}}
   for(const p of ['last-frame.png','exact-frame.png','draft-frame.png']){const cached=path.join(dir,p);if(fs.existsSync(cached)&&fs.statSync(cached).mtimeMs>=modified&&accept(n,cached,sig))return}
   for(const time of [2,8,20]){if(busy()){queue.add(n);return}await frame(n,time,tmp);if(signature(n)!==sig){queue.add(n);return}if(accept(n,tmp))return}
   throw Error('未找到非空画面；请运行到有对象的时间点后重试');
  }catch(e){fs.writeFileSync(statusFile(n),JSON.stringify({signature:sig,error:String(e.message),at:new Date().toISOString()}))}
  finally{try{fs.unlinkSync(tmp)}catch{}}
 }
 function schedule(n){try{if(activeName===n)return;const sig=signature(n),status=read(statusFile(n));if(status?.signature===sig&&(status.error?!shouldRetry(n,sig,status):fs.existsSync(file(n))))return;if(fs.existsSync(file(n))&&!status&&fs.statSync(file(n)).mtimeMs>=fs.statSync(path.join(projectPath(n),'scene.py')).mtimeMs){fs.writeFileSync(statusFile(n),JSON.stringify({signature:sig}));return}queue.add(n);kick()}catch{}}
 function kick(){if(timer||running||!queue.size)return;timer=setTimeout(async()=>{timer=null;if(busy()){kick();return}running=true;const n=queue.values().next().value;activeName=n;queue.delete(n);try{await build(n)}catch{}finally{running=false;activeName=null;kick()}},1500);timer.unref?.()}
 return{schedule,accept,video,error:n=>fs.existsSync(file(n))?null:read(statusFile(n))?.error||null};
};
