const fs = require('node:fs');
const path = require('node:path');

function runtimeLayout(root, platform = process.platform) {
  const windows = platform === 'win32';
  const scripts = path.join(root, 'venv', windows ? 'Scripts' : 'bin');
  return {
    scripts,
    packages: windows ? path.join(root, 'venv', 'Lib', 'site-packages') : path.join(root, 'venv', 'lib', 'python3.11', 'site-packages'),
    python: windows ? [path.join(root, 'python311', 'python.exe'), path.join(scripts, 'python.exe')] : [path.join(scripts, 'python3')],
    manim: path.join(scripts, windows ? 'manimgl.exe' : 'manimgl'),
  };
}

function findExecutable(command, platform = process.platform, env = process.env, exists = fs.existsSync) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(command)) return null;
  const windows = platform === 'win32';
  const p = windows ? path.win32 : path.posix;
  const folders = (env.PATH || '').split(windows ? ';' : ':').filter(Boolean);
  if (platform === 'darwin') folders.push('/opt/homebrew/bin', '/usr/local/bin', '/Library/TeX/texbin', path.join(require('node:os').homedir(), 'Library/TinyTeX/bin/universal-darwin'), '/usr/bin', '/bin');
  const suffixes = windows && !p.extname(command) ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const folder of folders) for (const suffix of suffixes) {
    const candidate = p.join(folder, command + suffix);
    if (exists(candidate)) return candidate;
  }
  return null;
}
module.exports = { runtimeLayout, findExecutable };
