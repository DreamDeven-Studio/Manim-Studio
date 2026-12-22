const fs=require('fs'),path=require('path'),crypto=require('crypto'),{spawnSync}=require('child_process');
module.exports=function createWorkbench(host){
 let checkpoint=null,busy=false;
 const helper=()=>host.runtimeScript('interactive_workbench.py');
 function plan(payload){
  const result=spawnSync(host.python(),[helper()],{input:JSON.stringify(payload),encoding:'utf8',windowsHide:true,timeout:5000,maxBuffer:16*1024*1024});
  try{return JSON.parse(result.stdout)}catch{return {ok:false,message:'片段或参数检查失败'}}
 }
 async function wait(file,timeout){
  const until=Date.now()+timeout;
  while(Date.now()<until){
   try{const data=JSON.parse(fs.readFileSync(file,'utf8'));fs.unlinkSync(file);return data}catch{}
   if(!host.running())return {ok:false,message:'运行已停止'};
   await new Promise(resolve=>setTimeout(resolve,30));
  }
  return {ok:false,message:'执行超时，请停止后检查所选动画'};
 }
 async function execute(payload){
  if(busy)return {ok:false,message:'上一项操作尚未完成'};
  busy=true;
  try{
   const dir=path.join(host.project(),'.studio-workbench');fs.mkdirSync(dir,{recursive:true});
   if(payload.action==='block'){
    const prepared=plan(payload);if(!prepared.ok)return prepared;
    const key=host.project()+'|'+prepared.key+'|'+payload.quality+'|'+(host.fingerprint?.(payload.quality)||'');
    const reused=prepared.reusable&&checkpoint?.key===key&&checkpoint?.run===host.runId()&&host.running();
    if(!reused){
     await host.stop();
     const file=path.join(dir,'local-scene.py'),ready=path.join(dir,'ready.json');
     fs.rmSync(ready,{force:true});fs.writeFileSync(file,prepared.source,'utf8');
     const started=host.launch({sceneName:payload.scene,quality:payload.quality,startPaused:false,workbenchFile:file,workbenchReady:ready});
     if(!started.ok)return started;
     const initialized=await wait(ready,30000);if(!initialized.ok){await host.stop();return initialized;}
     checkpoint={key,run:host.runId()};
    }
    payload={action:'block',block:prepared.block,reused};
   }
   if(!host.running())return {ok:false,message:'请先打开当前场景'};
   const response=path.join(dir,crypto.randomUUID()+'.json');
   host.control({workbenchRequest:{...payload,id:crypto.randomUUID(),response}});
   const result=await wait(response,60000);
   if(!result.ok&&result.message.startsWith('执行超时')){await host.stop();checkpoint=null;}
   if(payload.action==='block')host.pause();
   return {...result,reused:payload.reused};
  }catch(error){return {ok:false,message:error.message}}
  finally{busy=false}
 }
 return {plan,execute};
};
