// Stream only explicitly registered preview files; never expose arbitrary paths.
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const SCHEME = 'studio-preview';
class PreviewMedia {
  constructor(limit = 8) { this.limit = limit; this.entries = new Map(); }
  url(file) {
    const stat = fs.statSync(file);
    if (!stat.isFile() || !stat.size) return null;
    const version = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
    for (const [token, entry] of this.entries) {
      if (entry.file !== file) continue;
      this.entries.delete(token);
      if (entry.version === version) {
        this.entries.set(token, entry);
        return `${SCHEME}://media/${token}`;
      }
    }
    const token = randomUUID();
    this.entries.set(token, { file, version, size: stat.size });
    while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value);
    return `${SCHEME}://media/${token}`;
  }
  handle(request) {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes',
      'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' };
    const fail = status => new Response(null, { status, headers });
    let url;
    try { url = new URL(request.url); } catch { return fail(400); }
    if (url.protocol !== SCHEME + ':' || url.hostname !== 'media' || !/^\/[a-f0-9-]{36}$/.test(url.pathname)) return fail(404);
    const entry = this.entries.get(url.pathname.slice(1));
    if (!entry) return fail(404);
    if (!['GET', 'HEAD'].includes(request.method)) return fail(405);
    try {
      const stat = fs.statSync(entry.file);
      if (`${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` !== entry.version) return fail(410);
    } catch { return fail(404); }
    const size = entry.size;
    let start = 0, end = size - 1, status = 200;
    const range = request.headers.get('range');
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      const invalid = () => { headers['Content-Range'] = `bytes */${size}`; return fail(416); };
      if (!match || (!match[1] && !match[2])) return invalid();
      if (!match[1]) {
        const suffix = Number(match[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) return invalid();
        start = Math.max(0, size - suffix);
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(size - 1, Number(match[2])) : end;
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return invalid();
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = String(end - start + 1);
    if (request.method === 'HEAD') return new Response(null, { status, headers });
    // A bounded 64 KiB stream replaces full-file Buffer -> base64 -> IPC copies.
    const stream = fs.createReadStream(entry.file, { start, end, highWaterMark: 64 * 1024 });
    return new Response(Readable.toWeb(stream, { strategy: {
      highWaterMark: 64 * 1024, size: chunk => chunk.byteLength,
    } }), { status, headers });
  }
}
module.exports = { PreviewMedia, SCHEME };
