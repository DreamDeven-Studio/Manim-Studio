const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const samples = path.resolve(__dirname, '../public/starters');
const sources = path.resolve(__dirname, '../runtime/starters');
const manifest = require('../public/starters/manifest.json');

function hash(bytes) {return crypto.createHash('sha256').update(bytes).digest('hex')}

for (const [id, hashes] of Object.entries(manifest)) {
  test('editable starter matches the packaged cover and sample: ' + id, ()=>{
    let source = fs.readFileSync(path.join(sources,id.replace(/11$|54$/,'')+'.py'),'utf8').replaceAll('\r\n','\n');
    if (id === 'orbit11' || id === 'orbit54') {
      const [a,b] = id.slice(-2);
      source = source.replace('horizontal = ValueTracker(3)','horizontal = ValueTracker('+a+')')
        .replace('vertical = ValueTracker(2)','vertical = ValueTracker('+b+')');
    }
    assert.equal(hash(source),hashes.source);
    assert.match(source,id==='area' ? /class MainScene\(Scene\)/ : /class MainScene\(InteractiveScene\)/);
    assert.match(source, /# studio-name:/);
    assert.doesNotMatch(source,/\/Users\/|tracers\.bin/);
    if (id!=='area') assert.match(source, /# studio-param:/);
    if (id==='camera') assert.equal((source.match(/# studio-camera-key /g)||[]).length,3);
    const image = fs.readFileSync(path.join(samples,id+'.png'));
    assert.equal(hash(image),hashes.png);
    assert.equal(hash(fs.readFileSync(path.join(sources,id+'.png'))),hashes.png);
    const video = path.join(samples,id+'.mp4');
    assert.equal(hash(fs.readFileSync(video)),hashes.mp4);
    const probe = spawnSync('ffprobe',['-v','error','-of','json','-show_entries','stream=duration,width,height,codec_type,codec_name',video],{encoding:'utf-8'});
    assert.equal(probe.status,0,probe.stderr||'ffprobe required');
    const {streams} = JSON.parse(probe.stdout);
    const v = streams.find(s=>s.codec_type==='video');
    assert.equal(v.codec_name,'h264');
    assert.ok(Number(v.duration)>1 && v.width>=640 && v.height>=360);
  });
}

test('UI dictionaries provide all four translations for each source string',()=>{
  const dictionary = require('../runtime/messages.json');
  for (const [key, strings] of Object.entries(dictionary)) {
    assert.ok(Array.isArray(strings) && strings.length===4 && strings.every(s=>typeof s==='string'&&s.length),key);
    const fields = value=>[...value.matchAll(/\{(name|count|time)\}/g)].map(m=>m[1]).sort();
    for(const s of strings) assert.deepEqual(fields(s),fields(key),key);
  }
});
