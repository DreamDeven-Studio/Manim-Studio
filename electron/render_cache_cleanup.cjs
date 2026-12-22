'use strict';

const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');

const DAY = 24 * 60 * 60 * 1000;
const GiB = 1024 ** 3;
const missing = error => error?.code === 'ENOENT';
const normalized = value => {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};
const contains = (parent, child) => parent === child || child.startsWith(parent + path.sep);
const overlaps = (left, right) => contains(left, right) || contains(right, left);
function processExists(value) {
  const pid = Number(value);
  // PID arguments are signed 32-bit values. Numeric directory names outside
  // that range cannot refer to a live process and must not be passed to kill.
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; } // EPERM and unknown errors preserve it.
}

// Cache maintenance only receives these app-owned directories. Source, stable
// preview files, final exports, runtime interpreters and project assets are never
// candidates. Callers must lock shared runtime cache roots until every worker
// (including export conversion) has closed its files.
async function cleanup({ projectRoots = [], userData, tempRoot, activePaths = [],
  now = Date.now(), maxBytes = GiB, maxAgeMs = DAY, maxEntries = 10_000 } = {}) {
  const result = { removedFiles: 0, removedBytes: 0, remainingBytes: 0,
    skippedActive: 0, skippedUnsafe: 0, truncated: false, scannedEntries: 0, errors: [] };
  const permanentLocks = [];
  const currentLocks = () => {
    const values = typeof activePaths === 'function' ? activePaths() : activePaths;
    return [...values.filter(value => typeof value === 'string' && value).map(normalized), ...permanentLocks];
  };
  const roots = [];
  const candidates = [];
  const seen = new Set();
  const error = (file, reason) => {
    if (result.errors.length < 32) result.errors.push({ path: file, code: reason?.code || String(reason) });
  };
  const locked = file => currentLocks().some(lock => overlaps(normalized(file), lock));
  const add = (file, whole = false, numeric = false) => {
    const key = normalized(file);
    if (seen.has(key)) return;
    seen.add(key); roots.push({ file: path.resolve(file), whole, numeric });
  };
  for (const project of projectRoots.filter(value => typeof value === 'string' && value)) {
    add(path.join(project, '.studio-preview', 'proxy-render'));
    add(path.join(project, '.studio-exports', '.work'));
  }
  if (typeof userData === 'string' && userData) {
    add(path.join(userData, 'runtime-data', 'temp'));
    // Treat shared disk/SQLite caches as a unit; deleting selected database
    // members would leave broken indexes. These roots are locked while in use.
    add(path.join(userData, 'runtime-data', 'local', 'cache'), true);
    add(path.join(userData, 'runtime-data', 'local', 'manim-studio-cache'), true);
  }
  if (typeof tempRoot === 'string' && tempRoot) {
    const library = path.join(tempRoot, 'manim-studio-library');
    permanentLocks.push(normalized(path.join(library, String(process.pid))));
    add(library, false, true);
  }

  // Check every ancestor, including a project or user-data symlink. Never walk
  // or remove a symlink, even when its target is inside a nominal cache root.
  async function noSymlink(file) {
    const absolute = path.resolve(file), parsed = path.parse(absolute);
    let current = parsed.root;
    for (const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
      current = path.join(current, part);
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) return false;
    }
    return true;
  }
  function count() {
    if (++result.scannedEntries <= maxEntries) return true;
    result.truncated = true;
    return false;
  }
  async function scan(file) {
    const candidate = { file, files: [], directories: [], size: 0, lastUsed: 0, safe: true };
    async function visit(current) {
      if (!candidate.safe || !count()) { candidate.safe = false; return; }
      if (locked(current)) { result.skippedActive++; candidate.safe = false; return; }
      let stat;
      try { stat = await fs.lstat(current); }
      catch (reason) { if (!missing(reason)) error(current, reason); candidate.safe = false; return; }
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
        result.skippedUnsafe++; candidate.safe = false; return;
      }
      candidate.lastUsed = Math.max(candidate.lastUsed, stat.mtimeMs, stat.atimeMs);
      if (stat.isFile()) {
        candidate.size += stat.size;
        candidate.files.push({ file: current, size: stat.size, ino: stat.ino, dev: stat.dev, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs });
        return;
      }
      // Record parents before children, then remove empty directories in reverse.
      candidate.directories.push({ file: current, ino: stat.ino, dev: stat.dev });
      try {
        const directory = await fs.opendir(current);
        for await (const entry of directory) {
          await visit(path.join(current, entry.name));
          if (!candidate.safe) break;
        }
      } catch (reason) { if (!missing(reason)) error(current, reason); candidate.safe = false; }
    }
    await visit(file);
    if (candidate.safe) candidates.push(candidate);
  }

  for (const root of roots) {
    if (result.truncated) break;
    // A locked job below a container protects that job, not its idle siblings.
    if (currentLocks().some(lock => contains(lock, normalized(root.file))) || (root.whole && locked(root.file))) {
      result.skippedActive++; continue;
    }
    try {
      if (!await noSymlink(root.file)) { result.skippedUnsafe++; continue; }
      if (root.whole) { await scan(root.file); continue; }
      const directory = await fs.opendir(root.file);
      for await (const entry of directory) {
        if (root.numeric && (!/^\d+$/.test(entry.name) || !entry.isDirectory())) {
          if (!count()) break;
          continue;
        }
        if (root.numeric && processExists(entry.name)) {
          // Another app/candidate instance can share the system temp root.
          // Preserve its session for the entire pass, including every final
          // live-lock check even if that process exits while scanning.
          permanentLocks.push(normalized(path.join(root.file, entry.name)));
          result.skippedActive++;
          if (!count()) break;
          continue;
        }
        await scan(path.join(root.file, entry.name));
        if (result.truncated) break;
      }
    } catch (reason) { if (!missing(reason)) error(root.file, reason); }
  }
  result.remainingBytes = candidates.reduce((total, candidate) => total + candidate.size, 0);
  candidates.sort((left, right) => left.lastUsed - right.lastUsed);
  for (const candidate of candidates) {
    const expired = now - candidate.lastUsed >= maxAgeMs;
    // An incomplete scan is a lower bound, so it cannot justify capacity-based
    // eviction. Complete old candidates can still be reclaimed safely.
    if (!expired && (result.truncated || result.remainingBytes <= maxBytes)) continue;
    if (locked(candidate.file)) { result.skippedActive++; continue; }
    try {
      if (!await noSymlink(candidate.file)) { result.skippedUnsafe++; continue; }
      // Recheck the complete file manifest before deleting anything. New files
      // are never recursively removed, and changed candidates wait for a later pass.
      let unchanged = true;
      for (const item of candidate.files) {
        if (!await noSymlink(item.file)) { unchanged = false; result.skippedUnsafe++; break; }
        const stat = await fs.lstat(item.file);
        if (!stat.isFile() || stat.ino !== item.ino || stat.dev !== item.dev || stat.size !== item.size ||
            stat.mtimeMs !== item.mtimeMs || stat.ctimeMs !== item.ctimeMs) { unchanged = false; break; }
      }
      if (!unchanged) continue;
      for (const item of candidate.files) {
        // Avoid recursive rm: a new or in-use file created after scanning is left.
        if (!await noSymlink(item.file)) { result.skippedUnsafe++; break; }
        const stat = await fs.lstat(item.file);
        if (!stat.isFile() || stat.ino !== item.ino || stat.dev !== item.dev || stat.size !== item.size ||
            stat.mtimeMs !== item.mtimeMs || stat.ctimeMs !== item.ctimeMs) break;
        // Worker registration and this check run on the same JS thread. Query
        // live locks after the last await, then unlink one file synchronously so
        // a new worker cannot start before an already scheduled unlink finishes.
        if (locked(candidate.file)) { result.skippedActive++; break; }
        fsSync.unlinkSync(item.file);
        result.removedFiles++;
        result.removedBytes += item.size;
        result.remainingBytes -= item.size;
      }
      for (const item of candidate.directories.reverse()) {
        try {
          if (!await noSymlink(item.file)) { result.skippedUnsafe++; continue; }
          const stat = await fs.lstat(item.file);
          if (locked(candidate.file)) { result.skippedActive++; break; }
          if (stat.isDirectory() && stat.ino === item.ino && stat.dev === item.dev) fsSync.rmdirSync(item.file);
        } catch (reason) {
          if (!missing(reason) && reason.code !== 'ENOTEMPTY' && reason.code !== 'EEXIST') error(item.file, reason);
        }
      }
    } catch (reason) { if (!missing(reason)) error(candidate.file, reason); }
  }
  return result;
}

module.exports = { cleanup };
