const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRelease } = require('./project_release_feed.cjs');

function updateAssetName(version, platform, arch) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('更新版本号无效');
  if (!['x64', 'arm64'].includes(arch) || !['win32', 'darwin'].includes(platform) || (platform === 'win32' && arch !== 'x64')) throw new Error('当前系统或架构没有更新通道');
  return platform === 'win32' ? `Manim-Studio-Setup-${version}-win-${arch}.exe` : `Manim-Studio-${version}-mac-${arch}.zip`;
}

function validateUpdate(info, currentVersion, platform, arch) {
  const name = updateAssetName(info?.version, platform, arch);
  const parts = value => value.split('.').map(Number);
  const next = parts(info.version), current = parts(currentVersion);
  const changed = next.findIndex((value, i) => value !== current[i]);
  if (changed < 0 || next[changed] < current[changed]) throw new Error('拒绝重复安装或降级');
  if (!Array.isArray(info.files) || info.files.length !== 1) throw new Error('更新清单必须只包含当前架构的完整安装包');
  const file = info.files[0];
  if (file.url !== name) throw new Error('更新包版本、系统或架构不匹配');
  if (typeof file.sha512 !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) || Buffer.from(file.sha512, 'base64').length !== 64) throw new Error('缺少有效的 SHA512 校验，已停止更新');
  if (!Number.isSafeInteger(file.size) || file.size <= 0) throw new Error('更新包大小无效');
  return Object.freeze({ ...file });
}

async function verifyFile(file, expected) {
  const stat = await fs.promises.stat(file);
  if (!stat.isFile() || stat.size !== expected.size) throw new Error('更新包大小校验失败');
  const hash = crypto.createHash('sha512');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest('base64') !== expected.sha512) throw new Error('更新包完整性校验失败');
}

class StudioUpdates {
  constructor({ updater, currentVersion, platform, arch, packaged, emit, prepareInstall, releaseInstall, busy, resolveFeed = resolveRelease, verify = verifyFile, installPackage = () => updater.quitAndInstall(false, true) }) {
    Object.assign(this, { updater, currentVersion, platform, arch, packaged, emit, prepareInstall, releaseInstall, busy, resolveFeed, verify, installPackage });
    this.status = { state: 'idle', currentVersion, latestVersion: currentVersion, message: '等待检查更新' };
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.autoRunAppAfterInstall = true;
    updater.channel = `stable-${arch}`;
    updater.allowDowngrade = false; // Setting channel can otherwise enable downgrades.
    updater.allowPrerelease = false;
    updater.disableWebInstaller = true;
    updater.disableDifferentialDownload = true;
    updater.on('error', error => this.fail(error));
    updater.on('download-progress', progress => this.set({ state: 'downloading', progress: Math.min(100, Math.max(0, progress.percent)), message: `正在后台下载更新 · ${Math.round(progress.percent)}%` }));
    updater.on('update-downloaded', event => { this.downloadedFile = event.downloadedFile; });
  }
  set(patch) { this.status = { ...this.status, ...patch }; this.emit(this.status); return this.status; }
  fail(error) {
    this.downloadedFile = null;
    this.expected = null;
    if (this.installing) { this.installing = false; this.releaseInstall(); }
    return this.set({ ok: false, state: 'error', message: `更新未完成：${error.message || error}。当前版本和项目已保留，可稍后重试。` });
  }
  snapshot() { return this.status; }
  check() {
    if (this.checking) return this.checking;
    if (this.downloading || this.installing || this.status.state === 'downloaded') return Promise.resolve(this.status);
    this.checking = this.doCheck().finally(() => { this.checking = null; });
    return this.checking;
  }
  async doCheck() {
    if (!this.packaged) return this.set({ ok: false, state: 'idle', message: '当前开发或候选构建未启用安装更新' });
    this.set({ ok: true, state: 'checking', message: '正在检查更新…' });
    try {
      updateAssetName(this.currentVersion, this.platform, this.arch);
      const feed = await this.resolveFeed(this.platform, this.arch);
      if (!feed) return this.set({ state: 'current', message: '当前没有适合此系统的已发布完整更新' });
      this.updater.setFeedURL({ provider: 'generic', url: feed.url });
      const result = await this.updater.checkForUpdates();
      if (!result || result.updateInfo.version === this.currentVersion) return this.set({ state: 'current', message: '当前已经是最新版本' });
      this.expected = validateUpdate(result.updateInfo, this.currentVersion, this.platform, this.arch);
      this.set({ state: 'available', latestVersion: result.updateInfo.version, downloadSize: this.expected.size, updateKind: 'full', message: `发现完整更新 ${result.updateInfo.version}` });
      return await this.download();
    } catch (error) { return this.fail(error); }
  }
  download() {
    if (this.downloading) return this.downloading;
    if (this.installing || this.status.state === 'downloaded') return Promise.resolve(this.status);
    if (!this.expected) return this.check();
    this.downloading = this.doDownload().finally(() => { this.downloading = null; });
    return this.downloading;
  }
  async doDownload() {
    try {
      this.downloadedFile = null;
      this.set({ ok: true, state: 'downloading', progress: 0, message: '正在后台下载完整更新…' });
      await this.updater.downloadUpdate();
      if (!this.downloadedFile) throw new Error('下载未完成');
      await this.verify(this.downloadedFile, this.expected);
      return this.set({ state: 'downloaded', progress: 100, message: '更新已下载并校验，可在工作完成后重启安装' });
    } catch (error) { return this.fail(error); }
  }
  async install() {
    if (this.installing || this.preparing) return this.status;
    if (this.status.state !== 'downloaded' || !this.downloadedFile) return this.set({ ok: false, message: '请先完成更新下载' });
    this.preparing = true;
    try {
      if (this.busy()) return this.set({ ok: false, message: '仍有任务运行，请完成或停止任务后再安装' });
      const permission = await this.prepareInstall();
      if (!permission.ok) { this.releaseInstall(); return this.set({ ok: false, message: permission.message }); }
      // Verify again after the confirmation and lock; never trust a stale cache.
      await this.verify(this.downloadedFile, this.expected);
      if (this.busy()) { this.releaseInstall(); return this.set({ ok: false, message: '仍有任务运行，已取消重启' }); }
      this.installing = true;
      this.set({ ok: true, state: 'installing', message: '正在安装并重启…' });
      await this.installPackage({ installer: this.downloadedFile, expected: this.expected, currentVersion: this.currentVersion, nextVersion: this.status.latestVersion });
      return this.status;
    } catch (error) { this.releaseInstall(); return this.fail(error); }
    finally { this.preparing = false; }
  }
  start() {
    if (!this.packaged) return;
    this.initialTimer = setTimeout(() => void this.check(), 30000);
    this.timer = setInterval(() => void this.check(), 4 * 60 * 60 * 1000);
    this.initialTimer.unref?.(); this.timer.unref?.();
  }
  stop() { clearTimeout(this.initialTimer); clearInterval(this.timer); }
}
module.exports = { StudioUpdates, updateAssetName, validateUpdate, verifyFile };
