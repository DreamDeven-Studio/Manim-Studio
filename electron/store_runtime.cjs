const fs = require('node:fs');
const path = require('node:path');
function storeRuntime(app, resources) {
  const root = path.join(resources,'runtime');
  const home = path.join(root,'venv');
  const tools = path.join(home,'bin');
  const tex = path.join(root,'tex');
  const scripts = path.join(root,'studio');
  const profile = path.join(app.getPath('appData'),'Manim Studio Store');
  fs.mkdirSync(profile,{recursive:true});
  for (const name of ['userData','sessionData']) app.setPath(name,profile);
  const projects = path.join(profile,'Projects');
  const tool = name => ['python3','ffmpeg','ffprobe','latex','dvisvgm'].includes(name) && fs.existsSync(path.join(tools,name)) ? path.join(tools,name) : null;
  const status = () => {
    const missing = ['python3','ffmpeg','ffprobe','latex','dvisvgm'].filter(k=>!tool(k));
    return {supported:false,state:missing.length?'failed':'ready',missing,optionalMissing:[]};
  };
  function env(project) {
    return {HOME:app.getPath('home'), TMPDIR:app.getPath('temp'), LANG:'en_US.UTF-8',
      PATH:tools,PYTHONHOME:home,PYTHONPATH:[scripts,project].join(':'),PYTHONNOUSERSITE:'1',
      PYTHONDONTWRITEBYTECODE:'1',PYTHONUTF8:'1',PYTHONSAFEPATH:'1',
      TEXMFROOT:tex,TEXMFCNF:path.join(tex,'texmf-dist/web2c'),TEXMFHOME:path.join(profile,'texmf'),
      TEXMFVAR:path.join(profile,'tex-cache'),TEXMFCONFIG:path.join(profile,'tex-config'),
      shell_escape:'f',openout_any:'p',MANIM_STUDIO_MAS:'1'};
  }
  return {projects,root,scripts,tool,status,env};
}
module.exports={storeRuntime};
