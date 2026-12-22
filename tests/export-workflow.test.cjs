'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { spawnSync, spawn } = require('node:child_process');
const main = path.resolve(__dirname, '../electron/main.cjs');
const source = fs.readFileSync(main, 'utf8').replace(/\r\n/g, '\n');
function studio(root, overrides = {}) {
  const c = vm.createContext({fs, path, crypto: require('node:crypto'), require: createRequire(main),
    projectPath: () => root, mainWindow: undefined, process, spawn, locate: () => 'ffmpeg',
    runtimeEnvironment: () => process.env, locateRuntimePython: () => null, emitLog() {}, ...overrides});
  for (const name of ['exportsFile', 'readExportHistory', 'writeExportHistory', 'updateExportRecord', 'findExportedVideo', 'runFfmpeg', 'finishExport']) {
    const index = source.indexOf('function ' + name + '(');
    assert.ok(index >= 0, name);
    vm.runInContext(source.slice(source.lastIndexOf('\n', index) + 1, source.indexOf('\n}\n', index) + 2), c);
  }
  return c;
}
function job(t, format = 'mp4') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-output-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const exportDir = path.join(root, '.studio-exports');
  const workDir = path.join(exportDir, '.work', 'job');
  fs.mkdirSync(workDir, {recursive: true});
  return {audioRoot: root, workDir, exportDir, format, sceneName: '光波', prefix: '123-光波', createdAt: new Date().toISOString(), id: '1'};
}
function sourceVideo(j) { return path.join(j.workDir, j.prefix + '.mp4'); }

test('busy history stays with its project and can recover from malformed records', t => {
  const j = job(t);
  const app = studio(j.audioRoot);
  fs.mkdirSync(path.join(j.audioRoot, '.studio'));
  fs.writeFileSync(app.exportsFile(), '[null,{},{"id":"orphan","createdAt":"no"}]');
  app.updateExportRecord({...j, audioClips: [{name:'example'}], status: 'rendering'});
  app.updateExportRecord({...j, status: 'failed', error: 'NameError: missing'});
  app.updateExportRecord({...j, audioRoot: j.workDir, id: '2'});
  const history = app.readExportHistory();
  assert.equal(history.length, 1);
  assert.equal(history[0].error, 'NameError: missing');
  assert.ok(!('audioClips' in history[0] || 'workDir' in history[0]));
  assert.deepEqual(fs.readdirSync(path.dirname(app.exportsFile())), ['exports.json']);
});

test('conversion failure or cancellation leaves no partial film in the output directory', async t => {
  const j = job(t, 'webm');
  fs.writeFileSync(sourceVideo(j), 'test');
  const ac = new AbortController();
  let fail = true;
  const app = studio(j.audioRoot, {});
  app.runFfmpeg = async args => {
    fs.writeFileSync(args.at(-1), 'partial');
    if (fail) throw new Error('failed conversion');
    ac.abort();
  };
  await assert.rejects(app.finishExport(j, ac.signal), /failed conversion/);
  fail = false;
  await assert.rejects(app.finishExport(j, ac.signal), { name: 'AbortError' });
  assert.deepEqual(fs.readdirSync(j.exportDir), ['.work']);
});

test('empty media and duplicate names cannot overwrite a previous film', async t => {
  const j = job(t);
  const app = studio(j.audioRoot);
  const signal = new AbortController().signal;
  fs.writeFileSync(sourceVideo(j), '');
  await assert.rejects(app.finishExport(j, signal), /为空/);
  fs.writeFileSync(sourceVideo(j), 'new');
  const target = path.join(j.exportDir, j.prefix + '.mp4');
  fs.writeFileSync(target, 'previous');
  await assert.rejects(app.finishExport(j, signal), /同名/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'previous');
});

test('staged MP4 audio mix and PNG sequence use actual FFmpeg', async t => {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('FFmpeg unavailable');
  for (const format of ['mp4', 'png-sequence']) {
    const j = job(t, format);
    const app = studio(j.audioRoot);
    const audio = require('../electron/audio_timeline.cjs');
    await audio.run('ffmpeg', ['-f','lavfi','-i','color=c=blue:s=160x90:r=10:d=1','-c:v','mpeg4',sourceVideo(j)]);
    if (format === 'mp4') j.audioClips = [audio.addPreset(j.audioRoot, 'impact', .1)];
    const target = await app.finishExport(j, new AbortController().signal);
    assert.equal(path.dirname(target), j.exportDir);
    if (format === 'mp4') {
      await audio.run('ffmpeg', ['-v','error','-i',target,'-map','0:a:0','-map','0:v:0','-f','null','-']);
    } else {
      assert.equal(fs.readdirSync(target).length, 10);
    }
  }
});

function launchHarness(t, issue = '') {
  const { EventEmitter } = require('node:events');
  const j = job(t);
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
  const events = [];
  const app = studio(j.audioRoot, {
    renderStorageIssue: () => issue, AbortController, process: { platform: 'darwin' }, sceneProcess: undefined, sceneRun: undefined, lastFrameProcess: undefined,
    threeBlueOneBrown: { readDependencyReport() {}, missingDependenciesForScene: () => [] },
    manimCommand: () => ({ prefix: [] }), validateSceneContent: () => ({ok: true, names: ['Main']}), qualityFlag: () => '-l',
    spawn: () => { assert.equal(issue, '', 'blocked export should not start a worker'); return child; }, stopBackgroundProxyForPreview() {}, stopExactFrameServer() {}, emitTransformHistory() {}, sha256: () => 'test',
    cleanupRenderJobOnClose() {}, emitSceneStatus() {}, emitPlaybackState() {}, clearEmbeddedScene() {}, liveControlChannel: {},
    stopRenderWorker() {}, emitExportProgress: event => events.push(event)
  });
  vm.runInContext('const EXPORT_FORMATS = new Set(["mp4", "webm"]);', app);
  for (const name of ['normalizeExportOptions', 'launchScene', 'stopSceneInternal']) {
    const index = source.indexOf('function ' + name + '(');
    vm.runInContext(source.slice(source.lastIndexOf('\n', index)+1, source.indexOf('\n}\n', index)+2), app);
  }
  const workbenchFile = path.join(j.audioRoot, 'scene.py');
  fs.writeFileSync(workbenchFile, 'class Main(Scene): pass');
  const start = () => app.launchScene({workbenchFile, sceneName:'Main', exportVideo:true, exportOptions:{ format:'webm' }});
  const result = start();
  if (!issue) assert.equal(result.ok, true);
  return {app, child, start, events, result};
}

test('low storage rejects export before creating a job, progress event or history entry', t => {
  const issue = '磁盘空间不足';
  const {app, events, result} = launchHarness(t, issue);
  assert.deepEqual({...result}, {ok: false, code: 'LOW_STORAGE', message: issue});
  assert.equal(app.sceneProcess, undefined);
  assert.equal(app.sceneRun, undefined);
  assert.equal(events.length, 0);
  assert.equal(fs.existsSync(app.exportsFile()), false);
  assert.deepEqual(fs.readdirSync(path.join(app.projectPath(), '.studio-exports', '.work')), ['job']);
});

test('failed renderer spawn with no exit event and split error output both produce a retryable record', t => {
  for (const failedSpawn of [true, false]) {
    const {app, child, events} = launchHarness(t);
    if (failedSpawn) child.emit('error', new Error('ENOENT'));
    else {
      child.stderr.emit('data', Buffer.from('NameErr'));
      child.stderr.emit('data', Buffer.from('or: missing_variable\n'));
    }
    child.emit('close', 1);
    assert.equal(app.sceneProcess, undefined);
    assert.equal(events.at(-1).active, false);
    const [record] = app.readExportHistory();
    assert.equal(record.status, 'failed');
    assert.equal(record.file, null);
    assert.equal(record.format, 'webm');
    assert.match(record.error, failedSpawn ? /ENOENT/ : /missing_variable/);
  }
});

test('conversion retains ownership, cancelling prevents late progress from reopening the job', async t => {
  const {app, child, start, events} = launchHarness(t);
  let reject;
  app.finishExport = () => new Promise((_, fail) => { reject = fail; });
  child.emit('close', 0);
  assert.equal(start().ok, false);
  assert.equal(events.at(-1).progress, 99);
  const signal = app.sceneRun.exportController.signal;
  await app.stopSceneInternal();
  assert.ok(signal.aborted);
  reject(new Error('cancelled conversion'));
  child.stdout.emit('data', Buffer.from('MANIM_STUDIO_EXPORT_TIME:12.5\n'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.at(-1).status, 'cancelled');
  assert.equal(app.readExportHistory()[0].status, 'cancelled');
  assert.equal(events.filter(e => !e.active).length, 1);
});
