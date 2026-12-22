const fs = require('node:fs');
const path = require('node:path');

// Keep this receipt independent of app releases and individual project folders.
// Deleting, archiving or renaming an example is a permanent user decision.
const examples = [
  ['分形星云','fractal'], ['积木运镜','camera'], ['双缝干涉','slits'], ['粒子星球','finale'],
  ['Welcome','light'], ['圆与正弦','sine'], ['李萨如曲线','orbit'], ['三维三叶结','knot'],
];

function initializeProjects(root, createProject) {
  fs.mkdirSync(root, {recursive:true});
  const receipt = path.join(root, '.initial-projects');
  if (fs.existsSync(receipt)) return;
  const trash = path.join(root, '.trash');
  const removed = new Set(fs.existsSync(trash) ? fs.readdirSync(trash).map(id=>id.replace(/^\d+-/,'')) : []);
  for (const [name,key] of examples) {
    if (removed.has(name) || fs.existsSync(path.join(root,name))) continue;
    createProject(name,key);
  }
  fs.writeFileSync(receipt, 'initialized\n', {flag:'wx'});
}

const previous = {
  "sine": "c17c64b2e94b23cf82f5242ed587c68c4c7255a037b57f059b623edcf6261d62",
  "knot": "136f457a6e15ed91c08aab961f81b22de2369d59e3ddc367f60c3c6759472636",
  "orbit": "722bd154b8719d5691c9a79a44b2792a15c0a3fa72069eb8a03aebb98a344190",
  "orbit11": "7251b420767adce6cdbae75e77a38a7554015c8e821b2769516e9724714e33b5",
  "orbit54": "e6de96380b145d8ccd6784b15f58fa4c7b3eda9328dac558c6a34ceac4fa2da1",
  "fractal": "8007ce1933c2de4205ed6b39cffdd2fb0d3246ab52ba7d0dec9cafa55d15d898",
  "camera": "a96ebd843a4cd649e789a7d3465851362a75c8b5d54e4246a4a27c39239e7870",
  "slits": "02d110ad21577507492b153ca00a7049634c4a7db42e36c0ca8263dd46b66caf",
  "finale": "0436b40aaf0b4a2b820e4b0a4883fdf5e02acc7509d997232b03ccbe1c0c4d1c",
  "light": "33a90a357fc5c6e2ed5f263eea0e3bb8b3fbc4ebb4605a4925b0ab8aae213065",
  "welcome": "84bf714e95dcf0bc4a6a3255901491d7a3daf90f29d3d5e2d47700a88223389d"
};

const crypto = require('node:crypto');
const digest = source => crypto.createHash('sha256').update(source.replaceAll('\r\n','\n')).digest('hex');
function refreshExamples(root, report=console.warn) {
  const {starterCode,coverStarter}=require('./scene_starters.cjs');
  for(const [name,key] of examples) {
    try {
      const folder=path.join(root,name),file=path.join(folder,'scene.py'),data=path.join(folder,'.studio');
      if(!fs.existsSync(file)||!fs.lstatSync(folder).isDirectory()||!fs.lstatSync(file).isFile())continue;
      if(fs.existsSync(data)&&!fs.lstatSync(data).isDirectory())continue;
      const meta=path.join(data,'project.json');
      const info=fs.existsSync(meta)?JSON.parse(fs.readFileSync(meta,'utf8')):{};
      const before=fs.readFileSync(file,'utf8');
      const legacy=name==='Welcome' && digest(before)===previous.welcome;
      if(info.archived || (info.displayName&&info.displayName!==name) ||
        (!legacy && (info.starter!==key || digest(before)!==previous[key])))continue;
      if(['object-keyframes.json','base-transforms.json'].some(f=>fs.existsSync(path.join(data,f))))continue;
      const next=starterCode(key);
      if(before===next)continue;
      const backup=path.join(data,'before-1.0.29.py');
      fs.mkdirSync(data,{recursive:true});
      if(!fs.existsSync(backup))fs.writeFileSync(backup,before,{flag:'wx'});
      if(fs.readFileSync(backup,'utf8')!==before||fs.readFileSync(file,'utf8')!==before)continue;
      const temp=file+'.'+crypto.randomUUID();
      fs.writeFileSync(temp,next,{flag:'wx'});
      fs.renameSync(temp,file);
      if(legacy)fs.writeFileSync(meta,JSON.stringify({...info,starter:key},null,2));
      coverStarter(key,folder,next);
      fs.rmSync(path.join(folder,'.studio-preview','last-frame.png'),{force:true});
    } catch(error){report(error);}
  }
}
module.exports={initializeProjects,refreshExamples};
