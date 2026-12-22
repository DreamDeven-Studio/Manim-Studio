'use strict';

const { execFile } = require('node:child_process');

// A start timestamp lets the delayed escalation reject a reused PID. Process
// names are deliberately absent: only descendants of explicitly watched jobs
// can enter the cleanup set.
function processSnapshot() {
  return new Promise((resolve, reject) => {
    execFile('/bin/ps', ['-axo', 'pid=,ppid=,lstart='], {
      encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 3000,
    }, (error, stdout) => {
      if (error) return reject(error);
      const rows = [];
      for (const line of stdout.split('\n')) {
        const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
        if (match) rows.push({ pid: Number(match[1]), ppid: Number(match[2]), identity: match[3] });
      }
      resolve(rows);
    });
  });
}

function createWorkerLifecycle(options = {}) {
  const enabled = (options.platform || process.platform) === 'darwin';
  const probe = options.probe || processSnapshot;
  const kill = options.kill || ((pid, signal) => process.kill(pid, signal));
  const graceMs = Math.max(0, options.graceMs ?? 1500);
  const closeWaitMs = Math.max(0, options.closeWaitMs ?? 1000);
  const records = new Map();
  let timer, sampling, closing = false;

  function live(child) { return child.exitCode == null && child.signalCode == null; }
  function signal(pid, name) { try { kill(pid, name); } catch { /* Already exited. */ } }
  function updateTimer() {
    if (!records.size || closing) { clearInterval(timer); timer = undefined; }
    else if (!timer) {
      timer = setInterval(() => { void sampleNow(); }, Math.max(100, options.intervalMs || 1000));
      timer.unref?.();
    }
  }
  function forget(record) {
    if (records.get(record.child) !== record) return;
    records.delete(record.child);
    record.child.removeListener('close', record.onClose);
    record.child.removeListener('error', record.onError);
    updateTimer();
  }
  function validRows(input) {
    const rows = new Map();
    for (const row of Array.isArray(input) ? input : []) {
      if (Number.isInteger(row.pid) && row.pid > 1 && row.pid !== process.pid && Number.isInteger(row.ppid) && typeof row.identity === 'string' && row.identity) rows.set(row.pid, row);
    }
    return rows;
  }
  function sampleNow() {
    if (!enabled || !records.size) return Promise.resolve(new Map());
    if (sampling) return sampling;
    sampling = Promise.resolve().then(probe).then(input => {
      const rows = validRows(input);
      const children = new Map();
      for (const row of rows.values()) {
        if (!children.has(row.ppid)) children.set(row.ppid, []);
        children.get(row.ppid).push(row.pid);
      }
      for (const record of records.values()) {
        // Captured descendants can survive a parent exit. Keep them only while
        // the timestamp still matches; never adopt unrelated reparented jobs.
        for (const [pid, identity] of record.known) if (rows.get(pid)?.identity !== identity) record.known.delete(pid);
        const root = rows.get(record.child.pid);
        if (!root || !live(record.child)) continue;
        if (record.identity && root.identity !== record.identity) continue;
        record.identity ||= root.identity;
        const descendants = new Set([root.pid]);
        for (const pid of descendants) for (const next of children.get(pid) || []) descendants.add(next);
        for (const pid of descendants) record.known.set(pid, rows.get(pid).identity);
      }
      return rows;
    }).catch(() => null).finally(() => { sampling = undefined; });
    return sampling;
  }
  function watch(child) {
    if (!enabled || !child || !Number.isInteger(child.pid) || child.pid <= 1 || child.pid === process.pid || !live(child)) return child;
    if (closing) { try { child.kill('SIGTERM'); } catch {} return child; }
    if (records.has(child)) return child;
    const record = { child, known: new Map(), identity: null, stopping: null, closed: false };
    record.onClose = () => { record.closed = true; forget(record); };
    record.onError = () => { if (!Number.isInteger(child.pid)) forget(record); };
    child.once('close', record.onClose);
    child.on('error', record.onError);
    records.set(child, record);
    updateTimer();
    void sampleNow();
    return child;
  }
  function waitForClose(record) {
    if (record.closed) return Promise.resolve();
    return new Promise(resolve => {
      let timeout;
      const finish = () => {
        clearTimeout(timeout);
        record.child.removeListener('close', finish);
        resolve();
      };
      record.child.once('close', finish);
      // Pipes inherited by an already orphaned process must not indefinitely
      // hold up Cmd-Q. Tracking remains until close even if this bound expires.
      timeout = setTimeout(finish, closeWaitMs);
    });
  }
  function stop(child) {
    const record = records.get(child);
    if (!enabled || !record) return Promise.resolve();
    if (record.stopping) return record.stopping;
    record.stopping = (async () => {
      const rows = await sampleNow();
      // The map uses insertion in root-to-leaf order. Reverse it so a writer is
      // stopped before the Python parent, while its ancestry is still known.
      const targets = [...record.known].reverse();
      for (const [pid, identity] of targets) {
        if (!rows || rows.get(pid)?.identity !== identity) continue;
        signal(pid, 'SIGTERM');
        signal(pid, 'SIGCONT'); // A suspended preview must be able to exit.
      }
      const rootCaptured = Boolean(rows && record.known.has(child.pid) && rows.get(child.pid)?.identity === record.known.get(child.pid));
      if (!rootCaptured && live(child)) {
        try { child.kill('SIGTERM'); child.kill('SIGCONT'); } catch {}
      }
      if (!targets.length && !live(child)) { await waitForClose(record); return; }
      await new Promise(resolve => setTimeout(resolve, graceMs));
      let survivors;
      try { survivors = validRows(await probe()); } catch { survivors = null; }
      if (survivors) {
        for (const [pid, identity] of targets) {
          if (survivors.get(pid)?.identity === identity) signal(pid, 'SIGKILL');
        }
      }
      if (!rootCaptured && live(child)) { try { child.kill('SIGKILL'); } catch {} }
      await waitForClose(record);
    })();
    return record.stopping;
  }
  async function stopAll({ close = false } = {}) {
    if (close) { closing = true; updateTimer(); }
    // Snapshot before signalling any parent so nested registered jobs and their
    // descendants remain attributable even when one parent exits immediately.
    await sampleNow();
    await Promise.all([...records.keys()].map(stop));
  }
  return { watch, stop, stopAll, sampleNow, get closing() { return closing; }, get size() { return records.size; } };
}

module.exports = { createWorkerLifecycle };
