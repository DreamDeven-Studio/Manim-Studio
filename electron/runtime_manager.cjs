const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const exec = require('node:util').promisify(execFile);
const { findExecutable } = require('./platform_runtime.cjs');
const ID = /^[a-z0-9][a-z0-9.-]{0,100}$/;
const SLOT = /^[a-z0-9][a-z0-9.-]{0,100}_[a-f0-9]{16}$/;
const COMPONENTS = ['Python 3.11', 'ManimGL', 'FFmpeg', 'Pango 文字渲染', '账号加密组件'];
function manifestFor(manifest, arch) {
  const m = manifest?.[arch];
  if (!m) return null;
  if (!ID.test(m.id) || m.arch !== arch || !Number.isSafeInteger(m.size) || m.size <= 0 || m.size > 2e9 || !Number.isSafeInteger(m.unpackedSize) || m.unpackedSize <= 0 || m.unpackedSize > 8e9 || !/^[a-f0-9]{64}$/.test(m.sha256)) throw Error('运行库清单无效');
  const url = new URL(m.url);
  if (url.origin !== 'https://yizhen.astereve.com' || url.pathname !== `/downloads/runtime/Manim-Runtime-${m.id}-mac-${arch}.tar.gz` || url.search || url.hash) throw Error('运行库下载地址无效');
  return m;
}
function activeRuntimeRoot(root) {
  try {
    const active = JSON.parse(fs.readFileSync(path.join(root, 'managed-active.json')));
    if (!SLOT.test(active.slot)) return root;
    const folder = path.join(root, 'managed', active.slot);
    if (fs.lstatSync(folder).isSymbolicLink() || !fs.existsSync(path.join(folder, 'venv/bin/python3'))) return root;
    return folder;
  } catch { return root; }
}
function runtimeEnv(prefix) {
  const env = { ...process.env, PATH: `${path.join(prefix, 'bin')}:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin`, PYTHONNOUSERSITE: '1', PYTHONUTF8: '1', PANGOCAIRO_BACKEND: 'fontconfig' };
  delete env.PYTHONHOME; delete env.PYTHONPATH;
  return env;
}
async function probe(root, arch, signal) {
  const prefix = path.join(root, 'venv'), python = path.join(prefix, 'bin/python3');
  if (!fs.existsSync(python)) return { ready: false, missing: COMPONENTS };
  try {
    const script = "import sys,platform,shutil,importlib,json\nmissing=[]\nif sys.version_info[:2]!=(3,11) or platform.machine()!=sys.argv[1]: missing.append('匹配架构的 Python 3.11')\nfor name,label in [('manimlib','ManimGL'),('manimpango','Pango 文字渲染'),('keyring','钥匙串组件'),('cryptography','账号加密组件')]:\n try: importlib.import_module(name)\n except Exception: missing.append(label)\nif not shutil.which('ffmpeg'): missing.append('FFmpeg')\nprint(json.dumps(missing))";
    const result = await exec(python, ['-c', script, arch === 'arm64' ? 'arm64' : 'x86_64'], { env: runtimeEnv(prefix), timeout: 30000, maxBuffer: 16384, signal });
    const missing = JSON.parse(result.stdout.trim().split('\n').at(-1));
    return { ready: missing.length === 0, missing };
  } catch { return { ready: false, missing: ['运行库缺失或无法加载，需要重新准备'] }; }
}
async function hashFile(file) { const h = crypto.createHash('sha256'); for await (const chunk of fs.createReadStream(file)) h.update(chunk); return h.digest('hex'); }
async function download(m, file, signal, progress) {
  const response = await fetch(m.url, { signal, redirect: 'error' });
  if (!response.ok || (response.headers.has('content-length') && Number(response.headers.get('content-length')) !== m.size)) throw Error('运行库下载失败，请稍后重试');
  const target = await fs.promises.open(file, 'w'); let bytes = 0;
  try { for await (const chunk of response.body) { bytes += chunk.length; if (bytes > m.size) throw Error('下载大小超出清单'); await target.writeFile(chunk); progress(bytes); } }
  finally { await target.close(); }
  if (bytes !== m.size) throw Error('下载未完成，请重试');
}
async function unpack(archive, folder, signal) {
  const listing = await exec('/usr/bin/tar', ['-tzf', archive], { signal, maxBuffer: 16 * 1024 * 1024 });
  for (const name of listing.stdout.split('\n').filter(Boolean)) if (name.startsWith('/') || name.split('/').includes('..') || name.includes('\\')) throw Error('运行库包含不安全的路径');
  await exec('/usr/bin/tar', ['-xzf', archive, '-C', folder, '--no-same-owner', '--no-same-permissions'], { signal, maxBuffer: 65536 });
  // Conda relocation must run at its permanent slot; never rename it afterward.
  const prefix = path.join(folder, 'venv');
  await exec(path.join(prefix, 'bin/python3'), [path.join(prefix, 'bin/conda-unpack')], { env: runtimeEnv(prefix), signal, timeout: 120000, maxBuffer: 65536 });
}
class RuntimeManager {
  constructor({ root, arch = process.arch, platform = process.platform, manifest = {}, emit = () => {}, busy = () => false, adapters = {} }) {
    Object.assign(this, { root, arch, platform, emit, busy }); this.manifest = platform === 'darwin' ? manifestFor(manifest, arch) : null;
    this.adapters = { probe, download, unpack, ...adapters }; this.pending = null; this.controller = null; this.checking = null;
    this.status = { supported: platform === 'darwin', id: this.manifest?.id || '', state: 'idle', missing: [], components: COMPONENTS, downloaded: 0, size: this.manifest?.size || 0, unpackedSize: this.manifest?.unpackedSize || 0, location: path.join(root, 'managed'), available: Boolean(this.manifest), message: '', latexOptional: true, optionalMissing: platform === 'darwin' ? ['latex', 'dvisvgm'].filter(name => !findExecutable(name, platform)) : [] };
  }
  snapshot() { return { ...this.status }; }
  set(patch) { Object.assign(this.status, patch); this.emit(this.snapshot()); return this.snapshot(); }
  async inspect() {
    if (this.pending || this.platform !== 'darwin') return this.snapshot();
    if (this.checking) return this.checking;
    this.checking = (async () => { this.set({ state: 'checking' }); const found = await this.adapters.probe(activeRuntimeRoot(this.root), this.arch); return this.set({ state: found.ready ? 'ready' : 'missing', missing: found.missing, message: found.ready ? '基础运行环境已就绪' : this.manifest ? '首次使用需要准备基础运行环境' : '当前版本尚未提供可下载的运行库，请安装更新的测试版' }); })().finally(() => { this.checking = null; });
    return this.checking;
  }
  install(confirmedId) {
    if (this.platform !== 'darwin' || !this.manifest || confirmedId !== this.manifest.id) return Promise.reject(Error('请先确认运行库下载信息'));
    if (this.pending) return this.pending;
    if (this.busy()) return Promise.reject(Error('请先停止渲染或更新，再准备运行库'));
    this.pending = this.perform().finally(() => { this.pending = null; this.controller = null; }); return this.pending;
  }
  cancel() { this.controller?.abort(); }
  async perform() {
    if (this.checking) await this.checking;
    const m = this.manifest, controller = new AbortController(); this.controller = controller;
    let folder;
    try {
      fs.mkdirSync(this.root, { recursive: true });
      const managed = path.join(this.root, 'managed'); fs.mkdirSync(managed, { recursive: true });
      if (fs.lstatSync(managed).isSymbolicLink()) throw Error('运行库目录不能是链接');
      const stats = await fs.promises.statfs(managed); if (stats.bavail * stats.bsize < m.size + m.unpackedSize + 200 * 1024 * 1024) throw Error('磁盘空间不足，请释放空间后重试');
      const cache = path.join(managed, `${m.id}.tar.gz`);
      let cached = false; try { cached = fs.lstatSync(cache).isFile() && !fs.lstatSync(cache).isSymbolicLink() && fs.statSync(cache).size === m.size && await hashFile(cache) === m.sha256; } catch {}
      if (!cached) {
        const partial = path.join(managed, `${m.id}.${crypto.randomBytes(8).toString('hex')}.part`);
        this.set({ state: 'downloading', downloaded: 0, message: '正在下载基础运行库' });
        try {
          await this.adapters.download(m, partial, controller.signal, bytes => this.set({ downloaded: bytes }));
          this.set({ state: 'verifying', message: '正在校验下载文件' });
          if (fs.statSync(partial).size !== m.size || await hashFile(partial) !== m.sha256) throw Error('运行库校验失败，请重新下载');
          if (fs.existsSync(cache)) fs.unlinkSync(cache);
          fs.renameSync(partial, cache);
        } finally { if (fs.existsSync(partial)) fs.unlinkSync(partial); }
      }
      controller.signal.throwIfAborted();
      const slot = `${m.id}_${crypto.randomBytes(8).toString('hex')}`; folder = path.join(managed, slot); fs.mkdirSync(folder);
      this.set({ state: 'installing', downloaded: m.size, message: '正在解压和准备隔离运行环境' });
      await this.adapters.unpack(cache, folder, controller.signal);
      controller.signal.throwIfAborted();
      this.set({ state: 'verifying', message: '正在检测运行库能否正常工作' });
      const found = await this.adapters.probe(folder, this.arch, controller.signal);
      if (!found.ready) throw Error('运行库启动检查未通过，请重试');
      controller.signal.throwIfAborted();
      const pointer = path.join(this.root, 'managed-active.json'), temp = pointer + '.tmp';
      fs.writeFileSync(temp, JSON.stringify({ slot, id: m.id, arch: this.arch })); fs.renameSync(temp, pointer);
      return this.set({ state: 'ready', missing: [], message: '基础运行环境已就绪，可以开始创作' });
    } catch (error) {
      // A failed attempt never changes the existing active pointer or user venv.
      return this.set({ state: controller.signal.aborted ? 'missing' : 'error', message: controller.signal.aborted ? '已取消，可稍后重试' : error.message });
    }
  }
}
module.exports = { RuntimeManager, activeRuntimeRoot, manifestFor, probe, runtimeEnv, download };

