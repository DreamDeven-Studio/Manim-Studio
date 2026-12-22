const fs = require('node:fs');
const path = require('node:path');

// Group existing scene directories without moving source or relative assets.
module.exports = function projectFolders(root) {
  const index = path.join(root, '.studio-folders.json');
  function valid(value) {
    const name = String(value || '').trim();
    if (!name || name.length > 80 || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || name === '.' || name === '..') throw Error('请输入有效的文件夹名称。');
    return name;
  }
  function read() {
    if (!fs.existsSync(index)) return [];
    const data = JSON.parse(fs.readFileSync(index, 'utf8').replace(/^\uFEFF/, ''));
    if (!Array.isArray(data.folders)) throw Error('项目文件夹索引格式无效，已保留原文件。');
    return [...new Set(data.folders.map(valid))];
  }
  function write(folders) {
    fs.mkdirSync(root, { recursive: true });
    const data = fs.existsSync(index) ? JSON.parse(fs.readFileSync(index,'utf8').replace(/^\uFEFF/,'')) : {};
    fs.writeFileSync(index, JSON.stringify({ ...data, version: 1, folders }, null, 2), 'utf8');
  }
  function create(value) {
    const name = valid(value), folders = read();
    if (!folders.includes(name)) write([...folders, name]);
    return name;
  }
  function assign(project, folder) {
    const name = valid(project), target = path.join(root, name);
    if (!fs.existsSync(path.join(target, 'scene.py')) || fs.lstatSync(target).isSymbolicLink()) throw Error('找不到可分组的本机场景项目。');
    const file = path.join(target, '.studio', 'project.json');
    const metadata = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : {};
    const value = folder ? create(folder) : null;
    if (value) metadata.folder = value;
    else delete metadata.folder;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(metadata, null, 2), 'utf8');
    return value;
  }
  function settings() {
    read();
    return fs.existsSync(index) ? (JSON.parse(fs.readFileSync(index,'utf8').replace(/^\uFEFF/,'')).settings || {}) : {};
  }
  function update(value, change) {
    const name=valid(value); create(name);
    const data=JSON.parse(fs.readFileSync(index,'utf8'));
    data.settings={...data.settings,[name]:{...(Object.hasOwn(data.settings||{},name)?data.settings[name]:{}),...change}};
    fs.writeFileSync(index,JSON.stringify(data,null,2));
  }
  function rename(value, next) {
    const name=valid(value),target=valid(next),folders=read();
    if(name===target)return target;
    if(folders.includes(target))throw Error('已经存在同名文件夹。');
    const changes=[];
    for(const e of fs.readdirSync(root,{withFileTypes:true})) {
      if(!e.isDirectory()||e.name.startsWith('.')||e.isSymbolicLink())continue;
      const file=path.join(root,e.name,'.studio','project.json');
      if(!fs.existsSync(file))continue;
      const original=fs.readFileSync(file,'utf8'),data=JSON.parse(original.replace(/^\uFEFF/,''));
      if(data.folder===target)throw Error('已经存在同名文件夹。');
      if(data.folder===name)changes.push({file,original,next:JSON.stringify({...data,folder:target},null,2)});
    }
    const original=fs.existsSync(index)?fs.readFileSync(index,'utf8'):null;
    const data=original?JSON.parse(original.replace(/^\uFEFF/,'')):{version:1,folders:[]};
    if(!folders.includes(name)&&!changes.length)throw Error('找不到文件夹。');
    data.folders=[...new Set([...folders.filter(f=>f!==name),target])];
    const oldSettings=Object.hasOwn(data.settings||{},name)?data.settings[name]:{};
    data.settings={...data.settings,[target]:oldSettings};delete data.settings[name];
    try { for(const c of changes)fs.writeFileSync(c.file,c.next);fs.writeFileSync(index,JSON.stringify(data,null,2)); }
    catch(error){for(const c of changes)fs.writeFileSync(c.file,c.original);if(original!==null)fs.writeFileSync(index,original);throw error;}
    return target;
  }
  function members(value) {
    const name=valid(value);
    return fs.readdirSync(root,{withFileTypes:true}).filter(e=>{
      if((!e.isDirectory()&&!e.isSymbolicLink())||e.name.startsWith('.'))return false;
      const file=path.join(root,e.name,'.studio','project.json');
      if(!fs.existsSync(file))return false;
      const data=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
      if(data.folder!==name)return false;
      if(e.isSymbolicLink())throw Error('文件夹包含链接项目，请先单独处理。');
      return true;
    }).map(e=>e.name);
  }
  function trash(value) {
    const name=valid(value),names=members(name),folders=read();
    if(!folders.includes(name)&&!names.length)throw Error('找不到文件夹。');
    const original=fs.existsSync(index)?fs.readFileSync(index,'utf8'):null;
    const data=original?JSON.parse(original):{version:1,folders:[]};
    const id=`${Date.now()}-${name}-${require('node:crypto').randomUUID().slice(0,8)}`;
    const target=path.join(root,'.trash',id),moved=[];
    fs.mkdirSync(path.join(target,'projects'),{recursive:true});
    fs.writeFileSync(path.join(target,'.folder-trash.json'),JSON.stringify({name,names,settings:data.settings?.[name]||{}},null,2));
    try {
      for(const n of names){fs.renameSync(path.join(root,n),path.join(target,'projects',n));moved.push(n);}
      data.folders=folders.filter(f=>f!==name);if(data.settings)delete data.settings[name];
      fs.writeFileSync(index,JSON.stringify(data,null,2));
    } catch(error) {
      for(const n of moved.reverse())fs.renameSync(path.join(target,'projects',n),path.join(root,n));
      if(original!==null)fs.writeFileSync(index,original);
      fs.rmSync(target,{recursive:true});throw error;
    }
    return id;
  }
  function restore(id) {
    if(path.basename(id)!==id||id==='.'||id==='..')throw Error('无效的回收站条目。');
    const target=path.join(root,'.trash',id),manifest=path.join(target,'.folder-trash.json');
    if(!fs.existsSync(manifest))return null;
    const saved=JSON.parse(fs.readFileSync(manifest,'utf8')),name=valid(saved.name),names=saved.names.map(valid);
    if(read().includes(name)||members(name).length||names.some(n=>fs.existsSync(path.join(root,n))))throw Error('存在同名文件夹或项目，请先重命名后再恢复；回收站内容已保留。');
    const original=fs.existsSync(index)?fs.readFileSync(index,'utf8'):null,moved=[];
    try {
      for(const n of names){fs.renameSync(path.join(target,'projects',n),path.join(root,n));moved.push(n);}
      update(name,saved.settings);
    } catch(error) {
      for(const n of moved.reverse())fs.renameSync(path.join(root,n),path.join(target,'projects',n));
      if(original!==null)fs.writeFileSync(index,original);
      throw error;
    }
    fs.rmSync(target,{recursive:true});return name;
  }
  function trashLabel(id) {
    const file=path.join(root,'.trash',id,'.folder-trash.json');
    if(!fs.existsSync(file))return {};
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    return {name:data.name,kind:'folder',count:data.names.length};
  }
  return { list: read, create, assign, settings, update, rename, members, trash, restore, trashLabel };
};
