let fs;
try { fs = require('original-fs'); } catch { fs = require('node:fs'); }
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const execFileAsync = require('node:util').promisify(execFile);
function applicationEnvironment(transactionFile) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MANIM_UPDATE_TRANSACTION;
  if (transactionFile) env.MANIM_UPDATE_TRANSACTION = transactionFile;
  return env;
}
async function registryOperation(mode, root, target) {
  await execFileAsync(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'update_registry.ps1'), '-Mode', mode, '-Target', target, '-Snapshot', path.join(root, 'registry.json')], { windowsHide: true });
}

function inside(root, file) {
  const relative = path.relative(path.resolve(root), path.resolve(file));
  return relative !== '' && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative);
}
function writeJson(file, value) {
  fs.writeFileSync(file + '.tmp', JSON.stringify(value));
  fs.renameSync(file + '.tmp', file);
}
async function copyTree(source, destination) {
  await fs.promises.mkdir(destination, { recursive: true });
  for (const entry of await fs.promises.readdir(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name), to = path.join(destination, entry.name);
    if (entry.isSymbolicLink()) throw new Error('恢复备份不接受链接目录');
    if (entry.isDirectory()) await copyTree(from, to);
    else if (entry.isFile()) await fs.promises.copyFile(from, to);
    else throw new Error('恢复备份包含不支持的文件');
  }
}
async function treeDigest(root) {
  const hash = crypto.createHash('sha512');
  async function walk(folder) {
    const entries = (await fs.promises.readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const file = path.join(folder, entry.name);
      hash.update(path.relative(root, file) + '\0');
      if (entry.isSymbolicLink()) throw new Error('备份中出现链接');
      if (entry.isDirectory()) { hash.update('directory\0'); await walk(file); }
      else { hash.update('file\0'); for await (const part of fs.createReadStream(file)) hash.update(part); }
    }
  }
  await walk(root); return hash.digest('base64');
}
function validateTransaction(tx, transactionFile) {
  const root = path.dirname(path.resolve(transactionFile));
  if (tx.schema !== 1 || !/^[a-f0-9]{32}$/.test(tx.id)) throw new Error('恢复事务无效');
  if (path.basename(root) !== tx.id || !inside(root, tx.backup) || tx.backup !== path.join(root, 'previous')) throw new Error('恢复备份路径无效');
  if (tx.target === path.parse(tx.target).root || inside(tx.target, root) || inside(root, tx.target)) throw new Error('恢复目标与事务目录不能重叠');
  if (fs.realpathSync(path.dirname(tx.target)) !== path.dirname(tx.target)) throw new Error('恢复目标父目录不能通过链接重定向');
  if (path.basename(tx.executable) !== 'Manim Studio.exe' || path.dirname(tx.executable) !== tx.target) throw new Error('恢复目标不是 Manim 安装目录');
  return root;
}
async function prepareRecovery({ target, userData, installer, expected, currentVersion, nextVersion, parentPid, captureRegistry = false }) {
  target = fs.realpathSync(target); userData = fs.realpathSync(userData);
  if (inside(target, userData) || target === userData) throw new Error('程序和用户数据目录必须分离才能安全回滚');
  const executable = path.join(target, 'Manim Studio.exe');
  if (!fs.existsSync(executable) || !fs.existsSync(path.join(target, 'resources', 'app.asar'))) throw new Error('仅支持完整安装版的恢复');
  // Refuse before installing when the current user cannot restore this location.
  const probe = path.join(path.dirname(target), `.manim-update-probe-${crypto.randomUUID()}`);
  fs.writeFileSync(probe, ''); fs.unlinkSync(probe);
  const id = crypto.randomBytes(16).toString('hex');
  const root = path.join(userData, 'update-recovery', id), backup = path.join(root, 'previous');
  await copyTree(target, backup);
  const backupDigest = await treeDigest(backup);
  if (backupDigest !== await treeDigest(target)) throw new Error('旧版本备份校验失败，已取消安装');
  const tx = { schema: 1, id, target, executable, backup, backupDigest, installer, expected, currentVersion, nextVersion, parentPid, captureRegistry, state: 'prepared' };
  const transactionFile = path.join(root, 'transaction.json'); validateTransaction(tx, transactionFile);
  // NSIS closes processes matching the application filename. Run recovery under
  // its own name, outside the immutable backup and the installation directory.
  for (const entry of await fs.promises.readdir(backup, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = entry.name === 'Manim Studio.exe' ? 'ManimUpdateRecovery.exe' : entry.name;
    await fs.promises.copyFile(path.join(backup, entry.name), path.join(root, name));
  }
  fs.copyFileSync(__filename, path.join(root, 'update_recovery.cjs'));
  fs.copyFileSync(path.join(__dirname, 'studio_updates.cjs'), path.join(root, 'studio_updates.cjs'));
  if (captureRegistry) {
    fs.copyFileSync(path.join(__dirname, 'update_registry.ps1'), path.join(root, 'update_registry.ps1'));
    await registryOperation('snapshot', root, target);
  }
  writeJson(transactionFile, tx);
  return { tx, transactionFile, root };
}
function childExit(child) {
  return new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => resolve(code)); });
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function renameWhenReleased(from, to) {
  for (let attempt = 0; ; attempt++) {
    try { await fs.promises.rename(from, to); return; }
    catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 149) throw error;
      await sleep(200);
    }
  }
}
async function restoreRecovery(tx, transactionFile) {
  const root = validateTransaction(tx, transactionFile);
  if (await treeDigest(tx.backup) !== tx.backupDigest) throw new Error('恢复备份校验失败，原目录未被修改');
  const stage = path.join(path.dirname(tx.target), `.manim-restore-${tx.id}`);
  if (!fs.existsSync(stage)) await copyTree(tx.backup, stage);
  if (await treeDigest(stage) !== tx.backupDigest) throw new Error('恢复副本校验失败');
  const failed = path.join(path.dirname(tx.target), `.manim-failed-${tx.id}`);
  if (fs.existsSync(failed)) throw new Error('失败版本保留目录已存在');
  let moved = false;
  try {
    if (fs.existsSync(tx.target)) { await renameWhenReleased(tx.target, failed); moved = true; }
    await renameWhenReleased(stage, tx.target);
  } catch (error) {
    if (moved && !fs.existsSync(tx.target)) await renameWhenReleased(failed, tx.target);
    throw error;
  }
  tx.state = 'rolled-back'; tx.failed = moved ? failed : null;
  writeJson(path.join(root, 'transaction.json'), tx);
  if (tx.captureRegistry) {
    try { await registryOperation('restore', root, tx.target); }
    catch (error) { tx.registryWarning = error.message; writeJson(path.join(root, 'transaction.json'), tx); }
  }
}
async function runRecovery(transactionFile, adapters = {}) {
  const tx = JSON.parse(fs.readFileSync(transactionFile));
  const root = validateTransaction(tx, transactionFile);
  const alive = adapters.alive || (pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; } });
  const install = adapters.install || (async () => {
    const child = spawn(tx.installer, ['--updated', '/S', `/D=${tx.target}`], { windowsHide: true, stdio: 'ignore' });
    return childExit(child);
  });
  const launch = adapters.launch || (() => spawn(tx.executable, [], { stdio: 'ignore', windowsHide: false, env: applicationEnvironment(transactionFile) }));
  fs.writeFileSync(path.join(root, 'watchdog-ready'), tx.id);
  // Never replace files until the old application has exited voluntarily.
  while (alive(tx.parentPid)) {
    if (fs.existsSync(path.join(root, 'cancel'))) return;
    await sleep(100);
  }
  try {
    const { verifyFile } = require('./studio_updates.cjs');
    await verifyFile(tx.installer, tx.expected);
    tx.state = 'installing'; writeJson(transactionFile, tx);
    const installCode = await install();
    if (installCode !== 0) throw new Error(`安装程序未成功完成（退出码 ${installCode}）`);
    tx.state = 'checking-startup'; writeJson(transactionFile, tx);
    const child = launch();
    let ended = false;
    const exited = childExit(child).then(() => { ended = true; }, () => { ended = true; });
    while (!ended) {
      try {
        const health = JSON.parse(fs.readFileSync(path.join(root, 'healthy')));
        if (health.id === tx.id && health.version === tx.nextVersion && health.pid === child.pid) {
          tx.state = 'committed'; writeJson(transactionFile, tx); child.unref(); return;
        }
      } catch {}
      // A slow or hung app is not forcibly killed; only an exited unhealthy app is restored.
      await sleep(100);
    }
    await exited;
    throw new Error('新版本未通过启动检查就已退出');
  } catch (error) {
    tx.error = error.message; writeJson(transactionFile, tx);
    await restoreRecovery(tx, transactionFile);
    const child = adapters.relaunch ? adapters.relaunch() : spawn(tx.executable, [], { detached: true, stdio: 'ignore', env: applicationEnvironment() });
    child?.unref?.();
  }
}
async function launchRecovery(prepared) {
  const { tx, root, transactionFile } = prepared;
  const child = spawn(path.join(root, 'ManimUpdateRecovery.exe'), [path.join(root, 'update_recovery.cjs'), transactionFile], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MANIM_UPDATE_TRANSACTION: '' } });
  let failed; child.once('error', error => { failed = error; }); child.unref();
  for (let i = 0; i < 100; i++) {
    if (failed) throw failed;
    if (fs.existsSync(path.join(root, 'watchdog-ready'))) return;
    await sleep(100);
  }
  fs.writeFileSync(path.join(root, 'cancel'), '');
  throw new Error('恢复守护程序未启动，已取消安装');
}
function readStartupRecovery(userData, version) {
  const file = process.env.MANIM_UPDATE_TRANSACTION;
  if (!file || !inside(path.join(userData, 'update-recovery'), file)) return null;
  const tx = JSON.parse(fs.readFileSync(file)); validateTransaction(tx, file);
  if (tx.nextVersion !== version || tx.state !== 'checking-startup') throw new Error('启动版本与更新事务不匹配');
  return { file, tx };
}
function markRecoveryHealthy(recovery) {
  writeJson(path.join(path.dirname(recovery.file), 'healthy'), { id: recovery.tx.id, version: recovery.tx.nextVersion, pid: process.pid });
}
if (require.main === module) runRecovery(process.argv[2]).catch(error => { try { fs.writeFileSync(path.join(path.dirname(process.argv[2]), 'recovery-error.txt'), error.stack); } catch {} process.exitCode = 1; });
module.exports = { inside, copyTree, treeDigest, prepareRecovery, restoreRecovery, runRecovery, launchRecovery, readStartupRecovery, markRecoveryHealthy, applicationEnvironment };
