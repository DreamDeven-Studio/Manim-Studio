const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const number=(v,min,max)=>Math.max(min,Math.min(max,Number(v)||0));
function normalize(clips){
 if(!Array.isArray(clips)||clips.length>300)throw Error('音效片段过多');
 const ids=new Set();
 return clips.map(c=>{if(!/^[a-zA-Z0-9_-]+\.wav$/.test(c.asset))throw Error('无效音效素材');
 const id=String(c.id||crypto.randomUUID());if(ids.has(id))throw Error('重复音效片段');ids.add(id);
 return {id,asset:c.asset,name:String(c.name||'音效').slice(0,60),start:number(c.start,0,86400),offset:number(c.offset,0,86400),duration:number(c.duration,.02,86400),gain:number(c.gain,0,1),fadeIn:number(c.fadeIn,0,30),fadeOut:number(c.fadeOut,0,30),muted:!!c.muted};});
}
function load(root,scene){const file=path.join(root,'.studio','audio.json');if(!fs.existsSync(file))return [];return normalize(JSON.parse(fs.readFileSync(file,'utf8')).scenes?.[scene]||[]);}
function save(root,scene,clips){clips=normalize(clips);const file=path.join(root,'.studio','audio.json');let data=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{version:1,scenes:{}};
 for(const c of clips)if(!fs.existsSync(assetPath(root,c.asset)))throw Error('音效文件已丢失：'+c.name);
 data.scenes ||= {};data.scenes[scene]=clips;fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(data,null,2));fs.renameSync(tmp,file);return clips;}
function assetPath(root,asset){if(!/^[a-zA-Z0-9_-]+\.wav$/.test(asset))throw Error('无效音效素材');return path.join(root,'assets','studio-audio',asset);}
function wav(samples,rate=48000){const b=Buffer.alloc(44+samples.length*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(samples.length*2,40);samples.forEach((v,i)=>b.writeInt16LE(Math.round(Math.max(-1,Math.min(1,v))*32767),44+2*i));return b;}
function preset(kind){const duration=kind==='impact'?.36:1.8;let seed=17;return {duration,buffer:wav(Array.from({length:Math.round(duration*48000)},(_,i)=>{const t=i/48000;seed=(1664525*seed+1013904223)>>>0;const noise=seed/4294967296*2-1;
 if(kind==='impact')return .55*(Math.sin(2*Math.PI*(120*t-60*t*t))*Math.exp(-20*t)+noise*.3*Math.exp(-70*t))*Math.min(1,t/.002);
 const fade=Math.sin(Math.PI*Math.min(1,t/duration))**2;return .16*fade*(Math.sin(2*Math.PI*261.63*t)+.5*Math.sin(2*Math.PI*392*t)+.35*Math.sin(2*Math.PI*523.25*t));}))};}
function addPreset(root,kind,start){if(!['impact','opening'].includes(kind))throw Error('未知音效');const {buffer,duration}=preset(kind);const asset='builtin-'+kind+'-v1.wav',file=assetPath(root,asset);fs.mkdirSync(path.dirname(file),{recursive:true});if(!fs.existsSync(file))fs.writeFileSync(file,buffer);return normalize([{id:crypto.randomUUID(),asset,name:kind==='impact'?'撞击':'开场',start,duration,gain:.8,fadeOut:.03}])[0];}
function run(executable,args,signal){return new Promise((resolve,reject)=>{signal?.throwIfAborted();let text='';const p=spawn(executable,['-nostdin','-y',...args],{windowsHide:true,signal});p.stderr.on('data',b=>text=(text+b).slice(-6000));p.on('error',reject);p.on('close',code=>code===0?resolve(text):reject(Error(text)));});}
async function importFile(root,file,ffmpeg,start){const stat=fs.statSync(file);if(stat.size>200*1024*1024)throw Error('音频文件超过200MB');const asset=crypto.randomUUID()+'.wav',output=assetPath(root,asset);fs.mkdirSync(path.dirname(output),{recursive:true});try{await run(ffmpeg,['-i',file,'-vn','-ac','1','-ar','48000','-t','3600','-c:a','pcm_s16le',output]);const b=fs.readFileSync(output);let at=12,duration=0;while(at+8<=b.length){const size=b.readUInt32LE(at+4);if(b.toString('ascii',at,at+4)==='data'){duration=size/96000;break;}at+=8+size+(size%2);}if(!duration)throw Error('无法读取音频时长');return normalize([{id:crypto.randomUUID(),asset,name:path.basename(file,path.extname(file)),start,duration,gain:1,fadeOut:0}])[0];}catch(e){if(fs.existsSync(output))fs.unlinkSync(output);throw e;}}
async function mix({root,clips,input,output,ffmpeg,duration,format,signal}){
 clips=normalize(clips).filter(c=>!c.muted&&c.gain>0&&c.start<duration);if(!clips.length)return false;
 // Decode the original track when present; preserve Manim's own add_sound audio.
 const original=output+'.source.wav';let originalAudio=false;
 try{await run(ffmpeg,['-i',input,'-vn','-ac','2','-ar','48000','-c:a','pcm_s16le',original],signal);originalAudio=true;}catch(e){if(!/does not contain any stream|matches no streams|no audio|Output file does not contain/i.test(e.message))throw e;}
 const args=['-i',input],filters=[],labels=[];let index=1;
 if(originalAudio){args.push('-i',original);filters.push(`[${index++}:a]apad,atrim=duration=${duration}[original]`);labels.push('[original]');}
 clips.forEach((c,i)=>{args.push('-i',assetPath(root,c.asset));const len=Math.min(c.duration,duration-c.start);filters.push(`[${index++}:a]atrim=start=${c.offset}:duration=${len},asetpts=PTS-STARTPTS,volume=${c.gain}${c.fadeIn>0?`,afade=t=in:d=${Math.min(c.fadeIn,len)}`:""}${c.fadeOut>0?`,afade=t=out:st=${Math.max(0,len-c.fadeOut)}:d=${Math.min(c.fadeOut,len)}`:""},adelay=${Math.round(c.start*1000)}:all=1[a${i}]`);labels.push(`[a${i}]`);});
 filters.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0,alimiter=limit=0.95:level=0:latency=1,apad,atrim=duration=${duration}[mix]`);
 try{await run(ffmpeg,[...args,'-filter_complex',filters.join(';'),'-map','0:v:0','-map','[mix]','-c:v','copy','-c:a',format==='webm'?'libopus':'aac','-b:a','192k','-t',String(duration),output],signal);}finally{if(fs.existsSync(original))fs.unlinkSync(original);}
 return true;
}
async function durationOf(ffmpeg,file,signal){const log=await run(ffmpeg,['-i',file,'-t','0.001','-f','null','-'],signal);const m=/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(log);if(!m)throw Error('无法读取视频时长，音效未导出');return +m[1]*3600+ +m[2]*60+ +m[3];}
function register({handle,project,projectName,dialog,window,ffmpeg}){
 const rootFor=r=>{if(!r||r.project!==projectName()||typeof r.scene!=='string')throw Error('项目已切换，请重新操作音效');return project();};
 const withUrl=(root,c)=>({...c,url:require('node:url').pathToFileURL(assetPath(root,c.asset)).href});
 handle('studio:audio-load',(_e,r)=>{const root=rootFor(r);return load(root,r.scene).map(c=>withUrl(root,c))});
 handle('studio:audio-save',(_e,r,clips)=>save(rootFor(r),r.scene,clips));
 handle('studio:audio-add',async(_e,r,kind,start)=>{const root=rootFor(r);let c;if(kind==='import'){const result=await dialog.showOpenDialog(window(),{title:'导入音效或配乐',properties:['openFile'],filters:[{name:'音频',extensions:['wav','mp3','m4a','aac','ogg','flac']}]});if(result.canceled)return null;rootFor(r);c=await importFile(root,result.filePaths[0],ffmpeg(),start);}else c=addPreset(root,kind,start);rootFor(r);return withUrl(root,c)});
}
module.exports={normalize,load,save,assetPath,addPreset,importFile,mix,run,durationOf,register};
