const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Only one project's cache is retained. Watch local dependencies without walking
// the project tree on every mouse event. Watch failures disable reuse safely.
class PreviewFrameCache {
  constructor(limit = 48 * 1024 * 1024) {
    this.limit = limit;
    this.entries = new Map();
    this.bytes = 0;
    this.revision = 0;
    this.pendingChanges = new Set();
    this.fileSignatures = new Map();
  }
  invalidate() {
    this.revision++;
    this.entries.clear();
    this.bytes = 0;
  }
  selectProject(project) {
    if (project === this.project) return;
    this.watcher?.close();
    this.project = project;
    this.pendingChanges.clear();
    this.fileSignatures.clear();
    this.invalidate();
    this.enabled = false;
    try {
      this.watcher = fs.watch(project, { recursive: true }, (_event, filename) => {
        const name = String(filename || '').replaceAll('\\', '/');
        if (/(^|\/)(\.studio-preview|__pycache__|\.git|\.history|\.studio-workbench|\.studio-exports)(\/|$)/.test(name)) return;
        // Atomic control writes are transport, not scene dependencies. Their
        // UUID temporary files generate notifications on every interaction.
        if (/^\.studio\/live-control\.json(?:\.[\w-]+\.tmp)?$/.test(name)) return;
        if (name === '.studio') return; // Windows also reports parent metadata for each atomic write.
        // Scene construction can rewrite unchanged cue/metadata files. Defer
        // comparing their content until the next cache operation, after the
        // write's truncate/rename notifications have coalesced. An unknown or
        // changed file still invalidates all frames conservatively.
        this.pendingChanges.add(name);
      });
      this.watcher.on('error', () => { this.enabled = false; this.invalidate(); });
      this.watcher.unref();
      this.enabled = true;
    } catch { /* No trustworthy invalidation: render normally. */ }
  }
  flushChanges() {
    if (!this.pendingChanges.size) return;
    const names = [...this.pendingChanges];
    this.pendingChanges.clear();
    if (names.length > 256) {
      this.fileSignatures.clear();
      this.invalidate();
      return;
    }
    let changed = false;
    for (const name of names) {
      let signature = null;
      if (name && !path.isAbsolute(name) && !name.split('/').includes('..')) {
        try {
          const file = path.join(this.project, name), stat = fs.lstatSync(file);
          if (stat.isFile()) signature = stat.size <= 4 * 1024 * 1024
            ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
            : `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
        } catch (error) { if (error.code === 'ENOENT') signature = 'missing'; }
      }
      if (signature === null || this.fileSignatures.get(name) !== signature) changed = true;
      this.fileSignatures.delete(name);
      this.fileSignatures.set(name, signature);
      if (this.fileSignatures.size > 256) this.fileSignatures.delete(this.fileSignatures.keys().next().value);
    }
    if (changed) this.invalidate();
  }
  signature(project, scene, source, mode) {
    this.selectProject(project);
    this.flushChanges();
    // Read small authoritative state files too, so same-tick edits cannot race
    // the filesystem notification. External assets outside the project aren't cached dependencies.
    const hash = crypto.createHash('sha256').update(JSON.stringify([project, scene, source, mode, this.revision]));
    for (const name of ['object-keyframes.json', 'base-transforms.json']) {
      try { hash.update(fs.readFileSync(path.join(project, '.studio', name))); }
      catch { hash.update(name + ':missing'); }
    }
    return hash.digest('hex');
  }
  put(signature, time, url, revision) {
    this.flushChanges();
    if (!this.enabled || revision !== this.revision) return;
    const key = `${signature}:${time}`;
    const size = Buffer.byteLength(url) * 2;
    if (size > this.limit) return;
    if (this.entries.has(key)) this.bytes -= this.entries.get(key).size;
    this.entries.delete(key);
    this.entries.set(key, { signature, time, url, size });
    this.bytes += size;
    while (this.bytes > this.limit) {
      const oldest = this.entries.keys().next().value;
      this.bytes -= this.entries.get(oldest).size;
      this.entries.delete(oldest);
    }
  }
  get(signature, time, nearby = false) {
    this.flushChanges();
    if (!this.enabled) return null;
    let match, key;
    for (const [candidateKey, entry] of this.entries) {
      const distance = Math.abs(entry.time - time);
      if (entry.signature === signature && (distance < 1e-6 || (nearby && distance <= .5)) &&
          (!match || distance < Math.abs(match.time - time))) { match = entry; key = candidateKey; }
    }
    if (!match) return null;
    this.entries.delete(key);
    this.entries.set(key, match);
    return { ...match, approximate: Math.abs(match.time - time) >= 1e-6 };
  }
}
module.exports = { PreviewFrameCache };
