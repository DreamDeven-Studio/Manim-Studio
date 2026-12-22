const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {starterCode} = require('../electron/scene_starters.cjs');
const {initializeProjects} = require('../electron/initial_projects.cjs');

function library(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-initial-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const create=(name,key)=>{
    const folder=path.join(root,name);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder,'scene.py'), starterCode(key),{flag:'wx'});
  };
  return {root, start:()=>initializeProjects(root,create), entries:()=>fs.readdirSync(root).filter(x=>!x.startsWith('.'))};
}
test('first launch creates real scenes once, even if the library is later emptied',t=>{
  const {root,start,entries}=library(t);
  start();
  assert.equal(entries().length,8);
  assert.equal(fs.readFileSync(path.join(root,'Welcome','scene.py'),'utf8'),starterCode('light'));
  fs.renameSync(path.join(root,'分形星云'),path.join(root,'我的星云'));
  start();
  assert.ok(!entries().includes('分形星云'));
  for(const name of entries())fs.rmSync(path.join(root,name),{recursive:true});
  start();
  assert.deepEqual(entries(),[]);
});
test('an upgrade respects same-name projects and archived trash',t=>{
  const {root,start,entries}=library(t);
  fs.mkdirSync(path.join(root,'.trash','123-Welcome'),{recursive:true});
  fs.mkdirSync(path.join(root,'双缝干涉'));
  const original=path.join(root,'双缝干涉','scene.py');
  fs.writeFileSync(original,'existing work');
  start();
  assert.ok(!entries().includes('Welcome'));
  assert.equal(entries().length,7);
  assert.equal(fs.readFileSync(original,'utf8'),'existing work');
});

test('migration only replaces original examples and retains backups and user edits',t=>{
  const {refreshExamples}=require('../electron/initial_projects.cjs');
  const {root,start}=library(t);start();
  const folder=path.join(root,'Welcome'),file=path.join(folder,'scene.py');
  const original=fs.readFileSync(path.join(__dirname,'../electron/main.cjs'),'utf8').match(/const DEFAULT_SCENE = `([\s\S]+?)`;/)[1].replaceAll('\r\n','\n');
  fs.writeFileSync(file,original+'# 我的改动');
  refreshExamples(root,assert.fail);
  assert.equal(fs.readFileSync(file,'utf8'),original+'# 我的改动');
  fs.writeFileSync(file,original);
  fs.mkdirSync(path.join(folder,'.studio'));
  const keys=path.join(folder,'.studio/object-keyframes.json');
  fs.writeFileSync(keys,'{}');
  refreshExamples(root,assert.fail);
  assert.equal(fs.readFileSync(file,'utf8'),original);
  fs.unlinkSync(keys);
  refreshExamples(root,assert.fail);
  assert.equal(fs.readFileSync(file,'utf8'),starterCode('light'));
  assert.equal(fs.readFileSync(path.join(folder,'.studio/before-1.0.29.py'),'utf8'),original);
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder,'.studio/project.json'))).starter,'light');
});
