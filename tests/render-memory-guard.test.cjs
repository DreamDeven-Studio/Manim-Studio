'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createGuard, isHeavyCommand } = require('../electron/render_memory_guard.cjs');

const GiB = 1024 ** 3;
function child(pid) { return Object.assign(new EventEmitter(), { pid, exitCode: null, signalCode: null }); }
function row(pid, ppid, gib) { return { pid, ppid, rssBytes: gib * GiB }; }
function sample(processes, extra = {}) { return { processes, swapUsedBytes: 0, freeBytes: 40 * GiB, ...extra }; }
function fixture(t, initial, extra = {}) {
  let value = initial;
  const signals = [], failures = [];
  const guard = createGuard({ platform: 'darwin', totalMemory: 24 * GiB, intervalMs: 60_000,
    probe: async () => value, kill: (pid, signal) => signals.push([pid, signal]),
    onLimit: (worker, reason) => failures.push([worker.pid, reason]), ...extra });
  t.after(() => guard.dispose());
  return { guard, signals, failures, set(value_) { value = value_; } };
}

test('only known Python render scripts and Blender qualify', () => {
  for (const script of ['manimgl_bootstrap.py', 'manimgl_frame_server.py', 'ai_validate.py', 'ce_validate.py', 'blender_scene.py']) {
    assert.equal(isHeavyCommand('/runtime/venv/bin/python3.11', ['-u', `/runtime/${script}`]), true);
  }
  assert.equal(isHeavyCommand('C:\\Blender\\blender.exe', ['-b', 'scene.blend']), true);
  assert.equal(isHeavyCommand('/Applications/Blender.app/Contents/MacOS/Blender', ['--background']), true);
  for (const [command, args] of [
    ['codex', ['manimgl_bootstrap.py']], ['node', ['manimgl_bootstrap.py']],
    ['python3', ['unrelated.py']], ['python3', ['unrelated.py', 'manimgl_bootstrap.py']],
    ['python3', ['-c', 'manimgl_bootstrap.py']], ['python3', ['-m', 'manimgl_bootstrap.py']],
  ]) assert.equal(isHeavyCommand(command, args), false);
});

test('process-tree budget stops only the registered root and descendants once', async t => {
  const f = fixture(t, sample([row(100, 1, 2), row(101, 100, 2), row(102, 101, 2), row(900, 1, 80)]));
  const worker = child(100);
  f.guard.watch(worker, '预览');
  await f.guard.sampleNow();
  assert.deepEqual(f.signals, [[102, 'SIGTERM'], [101, 'SIGTERM'], [100, 'SIGTERM']]);
  assert.equal(f.failures.length, 1);
  assert.match(worker.studioResourceFailure, /预览.*5\.0 GiB/);
  await f.guard.sampleNow();
  assert.equal(f.failures.length, 1);
});

test('aggregate budget stops the largest independent tree', async t => {
  const f = fixture(t, sample([row(100, 1, 4.5), row(200, 1, 4), row(900, 1, 90)]));
  f.guard.watch(child(100)); f.guard.watch(child(200));
  await f.guard.sampleNow();
  assert.deepEqual(f.signals, [[100, 'SIGTERM']]);
  assert.match(f.failures[0][1], /合计内存/);
});

test('memory budgets scale down on smaller machines', async t => {
  const f = fixture(t, sample([row(100, 1, 2)]), { totalMemory: 8 * GiB });
  const worker = child(100); f.guard.watch(worker); await f.guard.sampleNow();
  assert.match(worker.studioResourceFailure, /1\.8 GiB/);
});

test('SIGKILL escalation checks only captured targets that remain alive', async t => {
  const signals = [];
  const f = fixture(t, sample([row(100, 1, 3), row(101, 100, 3), row(900, 1, 90)]), {
    kill: (pid, signal) => {
      signals.push([pid, signal]);
      if (signal === 0 && pid === 101) throw new Error('already exited');
    },
  });
  const worker = child(100); f.guard.watch(worker); await f.guard.sampleNow();
  worker.emit('exit'); // A descendant may outlive a root; retain the escalation.
  await new Promise(resolve => setTimeout(resolve, 1550));
  assert.deepEqual(signals, [[101, 'SIGTERM'], [100, 'SIGTERM'], [101, 0], [100, 0], [100, 'SIGKILL']]);
});

test('overlapping registered trees are counted once in aggregate', async t => {
  const f = fixture(t, sample([row(100, 1, .5), row(101, 100, 4), row(200, 1, 3)]));
  f.guard.watch(child(100)); f.guard.watch(child(101)); f.guard.watch(child(200));
  await f.guard.sampleNow();
  assert.deepEqual(f.signals, []);
});

test('swap uses the first tracked sample as baseline and disk reserve is enforced', async t => {
  const f = fixture(t, sample([row(100, 1, .1)], { swapUsedBytes: 3 * GiB }));
  const worker = child(100); f.guard.watch(worker);
  await f.guard.sampleNow();
  assert.deepEqual(f.signals, []);
  f.set(sample([row(100, 1, .1)], { swapUsedBytes: 4.1 * GiB }));
  await f.guard.sampleNow();
  assert.match(worker.studioResourceFailure, /交换内存增长/);
  worker.emit('exit');
  const next = child(200);
  f.set(sample([row(200, 1, .1)], { swapUsedBytes: 5 * GiB }));
  f.guard.watch(next); await f.guard.sampleNow();
  assert.equal(next.studioResourceFailure, undefined, 'new workload gets a new swap baseline');
  f.set(sample([row(200, 1, .1)], { freeBytes: 16 * GiB, swapUsedBytes: 5 * GiB }));
  await f.guard.sampleNow();
  assert.equal(next.studioResourceFailure, undefined, 'exactly 16 GiB satisfies the reserve');
  f.set(sample([row(200, 1, .1)], { freeBytes: 16 * GiB - 1, swapUsedBytes: 5 * GiB }));
  await f.guard.sampleNow();
  assert.match(next.studioResourceFailure, /磁盘可用空间/);
});

test('probes never overlap; stale results after exit cannot kill a replacement', async t => {
  let finish, calls = 0;
  const f = fixture(t, null, { probe: () => { calls++; return new Promise(resolve => { finish = resolve; }); } });
  const oldWorker = child(100);
  f.guard.watch(oldWorker);
  const first = f.guard.sampleNow();
  assert.equal(first, f.guard.sampleNow());
  await Promise.resolve();
  assert.equal(calls, 1);
  oldWorker.emit('exit');
  const replacement = child(200); f.guard.watch(replacement);
  finish(sample([row(100, 1, 90), row(200, 1, 90)]));
  await first;
  assert.deepEqual(f.signals, []);
  const next = f.guard.sampleNow(); await Promise.resolve();
  finish(sample([row(200, 1, .1)])); await next;
  assert.equal(calls, 2);
});

test('failed probes, absent roots and non-macOS guards do not signal unrelated jobs', async t => {
  const f = fixture(t, null, { probe: async () => { throw new Error('ps output too large'); } });
  f.guard.watch(child(100)); await f.guard.sampleNow(); assert.deepEqual(f.signals, []);
  const absent = fixture(t, sample([row(900, 1, 100)], { freeBytes: GiB }));
  absent.guard.watch(child(100)); await absent.guard.sampleNow(); assert.deepEqual(absent.signals, []);
  const other = fixture(t, sample([row(100, 1, 100)]), { platform: 'linux' });
  other.guard.watch(child(100)); await other.guard.sampleNow(); assert.deepEqual(other.signals, []);
});

test('exit and close detach tracking, dispose ignores an in-flight probe', async t => {
  let calls = 0;
  const f = fixture(t, sample([]), { probe: async () => { calls++; return sample([]); } });
  const worker = child(100); f.guard.watch(worker); await f.guard.sampleNow();
  worker.emit('close'); await f.guard.sampleNow();
  assert.equal(calls, 1);
  assert.equal(worker.listenerCount('exit'), 0);
  let finish;
  const pending = fixture(t, null, { probe: () => new Promise(resolve => { finish = resolve; }) });
  pending.guard.watch(child(200)); const result = pending.guard.sampleNow(); await Promise.resolve();
  pending.guard.dispose(); finish(sample([row(200, 1, 100)])); await result;
  assert.deepEqual(pending.signals, []);
});

test('a small real child is sampled safely without a render', { skip: process.platform !== 'darwin', timeout: 10000 }, async t => {
  const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const failures = [];
  const guard = createGuard({ onLimit: (child, reason) => failures.push([child.pid, reason]), intervalMs: 60_000 });
  t.after(() => {
    guard.dispose();
    if (worker.exitCode === null && worker.signalCode === null) worker.kill();
  });
  await once(worker, 'spawn');
  // watch() starts sampling immediately. Register before it can send SIGTERM.
  const exited = once(worker, 'exit');
  // A pass-through spy records the actual OS values used in this exact probe.
  // Rechecking free space later could race a write near the 16 GiB boundary.
  const statfs = t.mock.method(fs, 'statfsSync');
  guard.watch(worker, '小进程测试');
  await guard.sampleNow();
  const readings = statfs.mock.calls;
  statfs.mock.restore();
  assert.deepEqual(readings.map(call => call.arguments[0]).sort(), [process.cwd(), os.tmpdir()].sort());
  const available = Math.min(...readings.map(({ result }) => Number(result.bavail) * Number(result.bsize)));
  assert.ok(Number.isFinite(available) && available >= 0);
  t.diagnostic(`Observed reserve probe: ${(available / GiB).toFixed(2)} GiB free`);
  if (available < 16 * GiB) {
    assert.equal(failures.length, 1);
    assert.deepEqual(failures[0], [worker.pid, worker.studioResourceFailure]);
    assert.match(worker.studioResourceFailure, /磁盘可用空间低于 16 GiB/);
    // Only the real guard may stop the worker on this path.
  } else {
    assert.deepEqual(failures, []);
    assert.equal(worker.studioResourceFailure, undefined);
    assert.equal(worker.exitCode, null);
    assert.equal(worker.signalCode, null);
    assert.ok(worker.kill('SIGTERM'));
  }
  assert.deepEqual(await exited, [null, 'SIGTERM']);
  await guard.sampleNow();
  assert.equal(failures.length, available < 16 * GiB ? 1 : 0);
});

test('lightweight limits require explicit true and stay fixed after construction', async t => {
  const clock = t.mock.method(global, 'setInterval');
  for (const choice of [undefined, false, 'true', 1, true]) {
    const options = {platform: 'darwin', lightweight: choice, probe: async () => sample([row(100, 1, .1)], {freeBytes: 6 * GiB}), kill() {}};
    const guard = createGuard(options);
    t.after(() => guard.dispose());
    options.lightweight = choice !== true;
    const worker = child(100);
    guard.watch(worker);
    assert.equal(clock.mock.calls.at(-1).arguments[1], choice === true ? 250 : 1000);
    await guard.sampleNow();
    if (choice === true) assert.equal(worker.studioResourceFailure, undefined);
    else assert.match(worker.studioResourceFailure, /低于 16 GiB/);
    guard.dispose();
  }
  clock.mock.restore();
});

test('lightweight tree includes descendants and the 1.25 GiB boundary is allowed', async t => {
  const f = fixture(t, sample([row(100, 1, 1), row(101, 100, .25)]), {lightweight:true});
  const worker = child(100);
  f.guard.watch(worker, '预览');
  await f.guard.sampleNow();
  assert.deepEqual(f.signals, []);
  f.set(sample([row(100, 1, 1), row(101, 100, .25 + 1/GiB)]));
  await f.guard.sampleNow();
  assert.deepEqual(f.signals, [[101,'SIGTERM'], [100,'SIGTERM']]);
  assert.match(worker.studioResourceFailure, /预览.*1\.25 GiB/);
});

test('lightweight aggregate stops only the largest tree above 1.75 GiB', async t => {
  const f = fixture(t, sample([row(100, 1, 1), row(200, 1, .75)]), {lightweight:true});
  f.guard.watch(child(100)); f.guard.watch(child(200));
  await f.guard.sampleNow();
  assert.deepEqual(f.signals, []);
  f.set(sample([row(100, 1, 1), row(200, 1, .75 + 1/GiB)]));
  await f.guard.sampleNow();
  assert.deepEqual(f.signals, [[100,'SIGTERM']]);
  assert.match(f.failures[0][1], /合计内存.*1\.75 GiB/);
});

test('lightweight mode still respects tighter physical-memory budgets', async t => {
  const options = {lightweight:true, totalMemory:4 * GiB};
  const tree = fixture(t, sample([row(100, 1, .9)]), options);
  tree.guard.watch(child(100));
  await tree.guard.sampleNow();
  assert.match(tree.failures[0][1], /0\.88 GiB/);
  const all = fixture(t, sample([row(100, 1, .8), row(200, 1, .7)]), options);
  all.guard.watch(child(100)); all.guard.watch(child(200));
  await all.guard.sampleNow();
  assert.deepEqual(all.signals, [[100,'SIGTERM']]);
  assert.match(all.failures[0][1], /合计内存.*1\.44 GiB/);
});

test('lightweight reserve and swap boundaries are inclusive, one byte over stops all registered trees', async t => {
  const roots = [row(100, 1, .2), row(200, 1, .1)];
  const baseline = 5 * GiB;
  const exact = {freeBytes: 4 * GiB, swapUsedBytes: baseline + 256 * 1024 ** 2};
  for (const [over, reason] of [
    [{freeBytes: exact.freeBytes - 1}, /低于 4 GiB/],
    [{swapUsedBytes: exact.swapUsedBytes + 1}, /增长超过 256 MiB/],
  ]) {
    const f = fixture(t, sample(roots, {swapUsedBytes: baseline}), {lightweight:true});
    f.guard.watch(child(100)); f.guard.watch(child(200));
    await f.guard.sampleNow();
    f.set(sample(roots, exact));
    await f.guard.sampleNow();
    assert.deepEqual(f.signals, []);
    f.set(sample(roots, {...exact, ...over}));
    await f.guard.sampleNow();
    assert.deepEqual(f.signals, [[100,'SIGTERM'],[200,'SIGTERM']]);
    for (const [, message] of f.failures) assert.match(message, reason);
  }
});
