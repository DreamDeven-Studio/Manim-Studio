const assert=require('node:assert/strict'), {test}=require('node:test');
const fs=require('node:fs'), path=require('node:path');
const {starterCode,storageIssue,starters}=require('../electron/scene_starters.cjs');
const dir=path.join(__dirname,'../public/starters');
test('the blank scene stays the default, and no arbitrary template names are accepted',()=>{
  assert.equal(starterCode(undefined,'plain'),'plain');
  for(const id of ['../scene',null,{},'toString','orbit55'])assert.throws(()=>starterCode(id,'plain'),/模板/);
});
test('all ten samples have covers, locally playable movies and editable sources',()=>{
  const manifest=require('../public/starters/manifest.json');
  assert.equal(starters.size,10);
  for(const key of starters.keys()){
    const code=starterCode(key);
    assert.match(code,/class MainScene\(InteractiveScene\)/);
    assert.match(code,/# studio-name:/);
    assert.match(code,/# studio-param:/);
    const hash=data=>require('node:crypto').createHash('sha256').update(data).digest('hex');
    assert.equal(hash(code.replaceAll('\r\n','\n')),manifest[key].source);
    for(const ext of ['mp4','png']) assert.equal(hash(fs.readFileSync(path.join(dir,key+'.'+ext))),manifest[key][ext]);
  }
  assert.match(starterCode('orbit54'),/horizontal = ValueTracker\(5\)\s+vertical = ValueTracker\(4\)/);
  assert.match(starterCode('orbit11'),/horizontal = ValueTracker\(1\)\s+vertical = ValueTracker\(1\)/);
});
test('mac preflight uses the minimum available data and temp storage and agrees with the 16 GiB guard',()=>{
 const read=n=>()=>({bsize:4096,bavail:n*262144});
 assert.equal(storageIssue('user','darwin',read(16)),'');
 assert.equal(storageIssue('user','win32',read(2)),'');
 assert.match(storageIssue('user','darwin',p=>read(p==='user'?24:3)()),/3.0 GiB/);
 assert.match(storageIssue('user','darwin',read(15.9999)),/15.9 GiB/);
});
test('only an explicit lightweight Mac preflight permits 4 GiB and still rejects either volume below it',()=>{
  const GiB = 1024 ** 3;
  const read = (user, temp = user) => p => ({ bsize: 1, bavail: p === 'user' ? user : temp });
  assert.equal(storageIssue('user', 'darwin', read(4 * GiB), true), '');
  assert.equal(storageIssue('user', 'darwin', read(16 * GiB - 1), true), '');
  for (const disks of [read(4 * GiB - 1, 24 * GiB), read(24 * GiB, 4 * GiB - 1)]) {
    assert.equal(storageIssue('user', 'darwin', disks, true), '磁盘剩余 3.9 GiB，轻量渲染需至少 4 GiB。');
  }
  assert.equal(storageIssue('user', 'darwin', read(0), true), '磁盘剩余 0.0 GiB，轻量渲染需至少 4 GiB。');
  assert.equal(storageIssue('user', 'darwin', read(4 * GiB)), '磁盘剩余 4.0 GiB，预览和导出需至少 16 GiB。');
  assert.equal(storageIssue('user', 'darwin', read(16 * GiB - 1), false), '磁盘剩余 15.9 GiB，预览和导出需至少 16 GiB。');
  assert.equal(storageIssue('user', 'win32', read(0), true), '');
});

test('camera template carries editable keyframes and every featured program is self-contained',()=>{
  assert.equal((starterCode('camera').match(/# studio-camera-key /g)||[]).length,3);
  for(const id of ['camera','fractal','light','slits','finale']){
    const source=starterCode(id);
    assert.doesNotMatch(source,/\/Users\/|tracers\.bin/);
    assert.match(source,/ValueTracker\(/);
  }
});

test('old temporary thumbnail failures retry once while code errors remain idle', async t=>{
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ms-covers-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const source='class TestScene: pass';
  const signature=require('node:crypto').createHash('sha256').update(source).digest('hex');
  const projectPath=name=>path.join(root,name);
  let starts=0;
  const covers=require('../electron/project_covers.cjs')({projectPath,busy:()=>false,python:()=>{starts++;return null}});
  for(const [name,error] of [['temporary','封面渲染提前退出'],['broken','代码运行失败']]){
    const folder=projectPath(name);
    fs.mkdirSync(path.join(folder,'.studio-preview'),{recursive:true});
    fs.writeFileSync(path.join(folder,'scene.py'),source);
    fs.writeFileSync(path.join(folder,'.studio-preview','cover-status.json'),JSON.stringify({signature,error}));
    covers.schedule(name);
  }
  await new Promise(resolve=>setTimeout(resolve,1800));
  assert.equal(covers.error('temporary'),'Manim 运行环境不可用');
  assert.equal(covers.error('broken'),'代码运行失败');
  covers.schedule('temporary');
  await new Promise(resolve=>setTimeout(resolve,1800));
  assert.equal(starts,1);
});
