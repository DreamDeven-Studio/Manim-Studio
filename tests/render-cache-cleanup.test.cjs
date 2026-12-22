'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { cleanup } = require('../electron/render_cache_cleanup.cjs');

const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'studio-cleanup-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'project'), userData = path.join(root, 'user-data'), tempRoot = path.join(root, 'temp');
  const proxy = path.join(project, '.studio-preview', 'proxy-render');
  const work = path.join(project, '.studio-exports', '.work');
  async function file(relative, size = 32, age = 0) {
    const target = path.join(root, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, Buffer.alloc(size));
    const date = new Date(now - age);
    await fs.utimes(target, date, date);
    return target;
  }
  async function oldTree(folder, age = 2 * DAY) {
    const date = new Date(now - age);
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) await oldTree(path.join(folder, entry.name), age);
      if (!entry.isSymbolicLink()) await fs.utimes(path.join(folder, entry.name), date, date);
    }
    await fs.utimes(folder, date, date);
  }
  const run = options => cleanup({ projectRoots: [project], userData, tempRoot, now, ...options });
  return { root, project, userData, tempRoot, proxy, work, file, oldTree, run };
}
async function exists(file) { try { await fs.lstat(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }

test('expired intermediates are removed while source, stable previews and final exports remain', async t => {
  const f = await fixture(t);
  const disposable = [await f.file('project/.studio-preview/proxy-render/timeline-123.mp4', 50, 2 * DAY),
    await f.file('project/.studio-exports/.work/job/source.mp4', 70, 2 * DAY)];
  await f.oldTree(f.work);
  const keep = [];
  for (const name of ['scene.py', 'character.blend', '.studio-preview/timeline-proxy-MainScene.mp4',
    '.studio-preview/last-frame.png', '.studio-preview/live-scene.py', '.studio-exports/final.mp4', 'assets/texture.png']) {
    keep.push(await f.file('project/' + name, 12, 5 * DAY));
  }
  keep.push(await f.file('user-data/runtime/venv/python3', 12, 5 * DAY));
  const result = await f.run();
  assert.equal(result.removedFiles, 2);
  assert.equal(result.removedBytes, 120);
  for (const file of disposable) assert.equal(await exists(file), false);
  for (const file of keep) assert.equal(await exists(file), true);
  assert.deepEqual(result.errors, []);
});

test('fresh cache stays until capacity is exceeded, then oldest disposable jobs are evicted first', async t => {
  const f = await fixture(t);
  const older = await f.file('project/.studio-preview/proxy-render/older.mp4', 60, 3 * 60 * 60 * 1000);
  const newer = await f.file('project/.studio-preview/proxy-render/newer.mp4', 60, 60 * 60 * 1000);
  assert.equal((await f.run({ maxBytes: 200 })).removedFiles, 0);
  const result = await f.run({ maxBytes: 70 });
  assert.equal(await exists(older), false);
  assert.equal(await exists(newer), true);
  assert.equal(result.remainingBytes, 60);
});

test('active job and descendant locks preserve the entire job while old sibling jobs are reclaimed', async t => {
  const f = await fixture(t);
  const active = await f.file('project/.studio-preview/proxy-render/active/source.mp4', 50, 2 * DAY);
  const idle = await f.file('project/.studio-preview/proxy-render/idle/source.mp4', 60, 2 * DAY);
  await f.oldTree(f.proxy);
  const result = await f.run({ activePaths: [active], maxBytes: 0 });
  assert.equal(await exists(active), true);
  assert.equal(await exists(idle), false);
  assert.ok(result.skippedActive >= 1);
  const locked = await f.run({ activePaths: [f.project], maxBytes: 0 });
  assert.equal(locked.removedFiles, 0);
});

test('shared runtime caches are evicted as a whole only when unlocked', async t => {
  const f = await fixture(t);
  const db = await f.file('user-data/runtime-data/local/manim-studio-cache/manim/cache.db', 50, 2 * DAY);
  const value = await f.file('user-data/runtime-data/local/manim-studio-cache/manim/00/value.val', 60, 2 * DAY);
  await f.oldTree(path.join(f.userData, 'runtime-data'));
  const first = await f.run({ activePaths: [db], maxBytes: 0 });
  assert.equal(first.removedFiles, 0);
  assert.equal(await exists(db), true);
  assert.equal(await exists(value), true);
  const second = await f.run();
  assert.equal(second.removedFiles, 2);
});

test('a worker registering after cleanup starts is protected by live lock lookup', async t => {
  const f = await fixture(t);
  const output = await f.file('project/.studio-preview/proxy-render/new-worker/output.mp4', 40, 2 * DAY);
  await f.oldTree(f.proxy);
  const locks = [];
  const pending = f.run({ activePaths: () => locks, maxBytes: 0 });
  // Registration occurs while cleanup has yielded to the filesystem. A one-time
  // lock snapshot at function entry would miss this worker and delete its file.
  locks.push(path.dirname(output));
  const result = await pending;
  assert.equal(await exists(output), true);
  assert.equal(result.removedFiles, 0);
  assert.ok(result.skippedActive >= 1);
});

test('runtime temporary data and only stale numeric library sessions are eligible', async t => {
  const f = await fixture(t);
  const temp = await f.file('user-data/runtime-data/temp/job/output.png', 20, 2 * DAY);
  const cache = await f.file('user-data/runtime-data/local/cache/font/data', 30, 2 * DAY);
  const missingPid = 2147483646;
  assert.throws(() => process.kill(missingPid, 0), error => error.code === 'ESRCH');
  const oldLibrary = await f.file(`temp/manim-studio-library/${missingPid}/example/output.mp4`, 40, 2 * DAY);
  const currentLibrary = await f.file(`temp/manim-studio-library/${process.pid}/example/output.mp4`, 50, 2 * DAY);
  const otherLiveLibrary = await f.file(`temp/manim-studio-library/${process.ppid}/example/output.mp4`, 50, 2 * DAY);
  const arbitrary = await f.file('temp/manim-studio-library/user-documents/notes.txt', 60, 2 * DAY);
  const unrelated = await f.file('temp/other-app/cache.bin', 60, 2 * DAY);
  await f.oldTree(f.userData);
  await f.oldTree(f.tempRoot);
  const result = await f.run();
  assert.equal(result.removedFiles, 3);
  for (const file of [temp, cache, oldLibrary]) assert.equal(await exists(file), false);
  for (const file of [currentLibrary, otherLiveLibrary, arbitrary, unrelated]) assert.equal(await exists(file), true);
});

test('symlink entries and any candidate containing them are left untouched', async t => {
  const f = await fixture(t);
  const asset = await f.file('project/assets/original.png', 80, 2 * DAY);
  const keep = await f.file('project/.studio-preview/proxy-render/job/output.mp4', 20, 2 * DAY);
  const link = path.join(path.dirname(keep), 'linked.png');
  await fs.symlink(asset, link);
  await f.oldTree(f.proxy);
  const result = await f.run({ maxBytes: 0 });
  assert.equal(result.removedFiles, 0);
  assert.ok(result.skippedUnsafe >= 1);
  for (const file of [asset, keep, link]) assert.equal(await exists(file), true);
});

test('symlink in an allowlisted path ancestor is not followed or removed', async t => {
  const f = await fixture(t);
  const asset = await f.file('external/proxy-render/important.mp4', 80, 2 * DAY);
  await fs.mkdir(f.project, { recursive: true });
  const link = path.join(f.project, '.studio-preview');
  await fs.symlink(path.join(f.root, 'external'), link);
  const result = await f.run({ maxBytes: 0 });
  assert.equal(result.removedFiles, 0);
  assert.ok(result.skippedUnsafe >= 1);
  assert.equal(await exists(asset), true);
  assert.equal(await exists(link), true);
});

test('oversized candidate trees are skipped within a bounded scan', async t => {
  const f = await fixture(t);
  for (let index = 0; index < 12; index++) await f.file(`project/.studio-preview/proxy-render/job/${index}.png`, 10, 2 * DAY);
  await f.oldTree(f.proxy);
  const result = await f.run({ maxEntries: 5, maxBytes: 0 });
  assert.equal(result.truncated, true);
  assert.ok(result.scannedEntries <= 6);
  assert.equal(result.removedFiles, 0);
  assert.equal((await fs.readdir(path.join(f.proxy, 'job'))).length, 12);
});

test('missing roots are harmless and arbitrary caller paths are never accepted as candidates', async t => {
  const f = await fixture(t);
  await f.file('user-data/preferences.json', 20, 10 * DAY);
  const result = await f.run({ maxBytes: 0 });
  assert.equal(result.removedFiles, 0);
  assert.deepEqual(result.errors, []);
  assert.equal(await exists(path.join(f.userData, 'preferences.json')), true);
});
