const fs=require('fs'),path=require('path'),crypto=require('crypto');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function key(project,scene,source,fingerprint,context=null){scene=String(scene||'MainScene');return {file:path.join(project,'.studio-preview','duration-'+hash(scene).slice(0,16)+'.json'),hash:hash(source),scene,fingerprint,context};}
const sorted=items=>items.sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)));
function signature(file){try{const stat=fs.statSync(file);return stat.isDirectory()?{directory:true}:stat.size<=4*1024*1024?{sha256:hash(fs.readFileSync(file))}:{size:stat.size,mtime:Math.floor(stat.mtimeMs)};}catch{return {missing:true};}}
function validDependencies(project,record){
 if(record?.version!==3||record.valid!==true||!record.inputs||!Array.isArray(record.outputs)||!record.directories)return false;
 const inputs=Object.entries(record.inputs),names=[...inputs.map(([name])=>name),...record.outputs];
 if(names.length>10000||Object.keys(record.directories).length>5000)return false;
 const safe=name=>typeof name==='string'&&!path.isAbsolute(name)&&!name.split(/[\\/]/).some(p=>p==='..');
 if(![...names,...Object.keys(record.directories)].every(safe))return false;
 const outputs=new Set(record.outputs);
 if(inputs.some(([name])=>outputs.has(name)))return false;
 if(!Object.entries(record.directories).every(([name,expected])=>{
  let actual;try{actual=sorted(fs.readdirSync(path.join(project,name)));}catch{actual=null;}
  return JSON.stringify(actual)===JSON.stringify(expected);
 }))return false;
 return inputs.every(([name,expected])=>JSON.stringify(signature(path.join(project,name)))===JSON.stringify(expected));
}
function read(key){try{
 const r=JSON.parse(fs.readFileSync(key.file,'utf8'));
 if(r.hash!==key.hash||r.scene!==key.scene||!Number.isFinite(r.duration)||r.duration<0)return null;
 if(r.context!==undefined&&r.context!==null&&r.context!==key.context)return null;
 if(r.dependencies)return key.context!==null&&validDependencies(path.dirname(path.dirname(key.file)),r.dependencies)?r.duration:null;
 return r.fingerprint===key.fingerprint?r.duration:null;
}catch{return null;}}
function write(key,duration,dependenciesFile){if(!key||!Number.isFinite(duration)||duration<0)return;try{
 const record={...key,file:undefined,duration};
 if(dependenciesFile&&key.context!==null){
  try{const dependencies=JSON.parse(fs.readFileSync(dependenciesFile,'utf8'));if(validDependencies(path.dirname(path.dirname(key.file)),dependencies))record.dependencies=dependencies;}catch{}
 }
 fs.mkdirSync(path.dirname(key.file),{recursive:true});fs.writeFileSync(key.file,JSON.stringify(record));
}catch{/* A missing optional cache must never stop playback. */}}
module.exports={key,read,write,signature,validDependencies};
