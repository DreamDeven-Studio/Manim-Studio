'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GiB = 1024 ** 3;

// Only the application's known render entry points qualify. Ordinary Python,
// Codex, shell commands and unrelated processes must never be auto-registered.
function isHeavyCommand(command, args = []) {
  const executable = path.basename(String(command || '').replace(/\\/g, '/')).toLowerCase();
  if (/^blender(?:\.exe)?$/.test(executable)) return true;
  if (!/^(?:python(?:\d+(?:\.\d+)*)?|pythonw|pypy(?:\d+)?)(?:\.exe)?$/.test(executable)) return false;
  for (let index = 0; index < args.length; index++) {
    const arg = String(args[index]);
    if (arg === '-c' || arg === '-m') return false;
    if (arg === '-X' || arg === '-W') { index++; continue; }
    if (arg.startsWith('-')) continue;
    return /^(?:manimgl_bootstrap|manimgl_frame_server|ai_validate|ce_validate|blender_[\w-]+)\.py$/i.test(path.basename(arg.replace(/\\/g, '/')));
  }
  return false;
}

function readCommand(command, args, maxBuffer) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { encoding: 'utf8', maxBuffer, timeout: 3000 }, (error, stdout) => error ? reject(error) : resolve(stdout));
  });
}

async function systemProbe(cwd) {
  const [processText, swapText] = await Promise.all([
    readCommand('/bin/ps', ['-axo', 'pid=,ppid=,rss='], 4 * 1024 * 1024),
    readCommand('/usr/sbin/sysctl', ['vm.swapusage'], 16 * 1024),
  ]);
  const processes = [];
  for (const line of processText.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
    if (match) processes.push({ pid: Number(match[1]), ppid: Number(match[2]), rssBytes: Number(match[3]) * 1024 });
  }
  const swap = /\bused\s*=\s*([\d.]+)\s*([KMGT])(?:i?B)?\b/i.exec(swapText);
  if (!swap) throw new Error('Cannot read swap usage');
  const freeBytes = Math.min(...[cwd, os.tmpdir()].map(location => {
    const stats = fs.statfsSync(location);
    return Number(stats.bavail) * Number(stats.bsize);
  }));
  return { processes, swapUsedBytes: Number(swap[1]) * 1024 ** ('KMGT'.indexOf(swap[2].toUpperCase()) + 1), freeBytes };
}

/**
 * lightweight must be explicitly true at creation. Budgets are fixed for the guard lifetime.
 * probe() => {processes: [{pid, ppid, rssBytes}], swapUsedBytes, freeBytes}.
 * kill(pid, signal) is injectable for tests; production uses process.kill.
 * watch() accepts children already identified by isHeavyCommand at the spawn site.
 */
function createGuard(options = {}) {
  const enabled = (options.platform || process.platform) === 'darwin';
  const memory = Number(options.totalMemory ?? os.totalmem());
  const totalMemory = Number.isFinite(memory) && memory > 0 ? memory : 24 * GiB;
  const lightweight = options.lightweight === true;
  const groupLimit = Math.min(totalMemory * .22, (lightweight ? 1.25 : 5) * GiB);
  const aggregateLimit = Math.min(totalMemory * .36, (lightweight ? 1.75 : 8) * GiB);
  const reserve = (lightweight ? 4 : 16) * GiB;
  const swapLimit = lightweight ? 256 * 1024 ** 2 : GiB;
  const intervalMs = Math.max(100, options.intervalMs || (lightweight ? 250 : 1000));
  const digits = lightweight ? 2 : 1;
  const probe = options.probe || (() => systemProbe(options.cwd || process.cwd()));
  const kill = options.kill || ((pid, signal) => process.kill(pid, signal));
  const onLimit = typeof options.onLimit === 'function' ? options.onLimit : () => {};
  const records = new Map();
  const escalations = new Set();
  let timer = null;
  let pending = null;
  let disposed = false;
  let generation = 0;
  let swapBaseline = null;

  function signal(pid, name) {
    try { kill(pid, name); return true; } catch { return false; }
  }

  function stop(record, reason, pids) {
    if (record.stopped || !records.has(record.child.pid)) return;
    record.stopped = true;
    record.child.studioResourceFailure = reason;
    // Descendants are stopped first. Never signal a process group or discover
    // targets by executable name: every PID comes from this registered tree.
    const targets = [...pids].reverse();
    for (const pid of targets) signal(pid, 'SIGTERM');
    const escalation = setTimeout(() => {
      escalations.delete(escalation);
      for (const pid of targets) if (signal(pid, 0)) signal(pid, 'SIGKILL');
    }, 1500);
    escalation.unref?.();
    escalations.add(escalation);
    try { onLimit(record.child, reason); } catch { /* Reporting must not disable protection. */ }
  }

  function applySample(sample) {
    if (!sample || !Array.isArray(sample.processes)) return;
    const rows = new Map();
    const children = new Map();
    for (const row of sample.processes) {
      if (!Number.isInteger(row.pid) || row.pid <= 1 || !Number.isInteger(row.ppid) || !Number.isFinite(row.rssBytes) || row.rssBytes < 0) continue;
      rows.set(row.pid, row);
      if (!children.has(row.ppid)) children.set(row.ppid, []);
      children.get(row.ppid).push(row.pid);
    }
    const groups = [];
    for (const record of records.values()) {
      if (record.stopped || !rows.has(record.child.pid)) continue;
      const pids = new Set([record.child.pid]);
      for (const pid of pids) for (const descendant of children.get(pid) || []) pids.add(descendant);
      groups.push({ record, pids, bytes: [...pids].reduce((sum, pid) => sum + (rows.get(pid)?.rssBytes || 0), 0) });
    }
    if (Number.isFinite(sample.swapUsedBytes) && sample.swapUsedBytes >= 0 && swapBaseline === null) swapBaseline = sample.swapUsedBytes;
    let systemReason = null;
    if (Number.isFinite(sample.freeBytes) && sample.freeBytes >= 0 && sample.freeBytes < reserve) {
      systemReason = `磁盘可用空间低于 ${reserve / GiB} GiB，已停止渲染，避免交换文件占满硬盘。`;
    } else if (Number.isFinite(sample.swapUsedBytes) && swapBaseline !== null && sample.swapUsedBytes - swapBaseline > swapLimit) {
      systemReason = `本次渲染期间系统交换内存增长超过 ${lightweight ? '256 MiB' : '1 GiB'}，已停止渲染，避免内存溢出。`;
    }
    if (systemReason) {
      for (const group of groups) stop(group.record, systemReason, group.pids);
      return;
    }
    const allPids = new Set(groups.flatMap(group => [...group.pids]));
    let aggregate = [...allPids].reduce((sum, pid) => sum + rows.get(pid).rssBytes, 0);
    for (const group of groups.sort((a, b) => b.bytes - a.bytes)) {
      let reason = null;
      if (group.bytes > groupLimit) reason = `${group.record.label}占用内存超过 ${(groupLimit / GiB).toFixed(digits)} GiB，已停止渲染，避免内存溢出。`;
      else if (aggregate > aggregateLimit) reason = `渲染任务合计内存超过 ${(aggregateLimit / GiB).toFixed(digits)} GiB，已停止内存占用最大的任务。`;
      if (reason) {
        stop(group.record, reason, group.pids);
        for (const pid of group.pids) if (allPids.delete(pid)) aggregate -= rows.get(pid).rssBytes;
      }
    }
  }

  function sampleNow() {
    if (!enabled || disposed || !records.size) return Promise.resolve();
    if (pending) return pending;
    const sampledGeneration = generation;
    pending = Promise.resolve().then(probe).then(sample => {
      if (!disposed && records.size && generation === sampledGeneration) applySample(sample);
    }).catch(() => { /* A failed/oversized probe cannot justify terminating a job. */ }).finally(() => { pending = null; });
    return pending;
  }

  function watch(child, label = '渲染任务') {
    if (!enabled || disposed || !child || !Number.isInteger(child.pid) || child.pid <= 1 || child.pid === process.pid || child.exitCode != null || child.signalCode != null) return () => {};
    if (records.has(child.pid)) return records.get(child.pid).remove;
    if (!records.size) { swapBaseline = null; generation++; }
    const record = { child, label: String(label), stopped: false };
    record.remove = () => {
      if (records.get(child.pid) !== record) return;
      records.delete(child.pid);
      child.removeListener?.('exit', record.remove);
      child.removeListener?.('close', record.remove);
      if (!records.size) {
        clearInterval(timer); timer = null; swapBaseline = null; generation++;
      }
    };
    records.set(child.pid, record);
    child.once?.('exit', record.remove);
    child.once?.('close', record.remove);
    if (!timer) { timer = setInterval(sampleNow, intervalMs); timer.unref?.(); }
    void sampleNow();
    return record.remove;
  }

  function dispose() {
    disposed = true;
    for (const record of records.values()) record.remove();
    clearInterval(timer); timer = null;
    for (const escalation of escalations) clearTimeout(escalation);
    escalations.clear();
  }

  return { watch, sampleNow, dispose };
}

module.exports = { createGuard, isHeavyCommand };
