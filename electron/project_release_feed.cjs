const RELEASE_REPO = 'DreamDeven-Studio/Software-Releases';
function chooseRelease(rows, platform, arch) {
  if (!['win32', 'darwin'].includes(platform) || !['x64', 'arm64'].includes(arch)) throw new Error('不支持的更新平台');
  const manifest = `stable-${arch}${platform === 'darwin' ? '-mac' : ''}.yml`;
  const candidates = rows.filter(r => !r.draft && !r.prerelease && /^manim-studio-v\d+\.\d+\.\d+$/.test(r.tag_name));
  candidates.sort((a, b) => {
    const av = a.tag_name.slice(14).split('.').map(Number), bv = b.tag_name.slice(14).split('.').map(Number);
    for (let i = 0; i < 3; i++) if (av[i] !== bv[i]) return bv[i] - av[i];
    return 0;
  });
  for (const r of candidates) {
    const version = r.tag_name.slice(14);
    const installer = platform === 'win32' ? `Manim-Studio-Setup-${version}-win-${arch}.exe` : `Manim-Studio-${version}-mac-${arch}.zip`;
    if (![manifest, installer].every(name => r.assets?.some(a => a.name === name && a.size > 0))) continue;
    return { version, url: `https://github.com/${RELEASE_REPO}/releases/download/${r.tag_name}/` };
  }
  return null;
}
async function resolveRelease(platform, arch, fetcher = globalThis.fetch) {
  const rows = [];
  for (let page = 1; page <= 20; page++) {
    const response = await fetcher(`https://api.github.com/repos/${RELEASE_REPO}/releases?per_page=100&page=${page}`, {
      headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`更新列表暂不可用（${response.status}）`);
    const batch = await response.json();
    if (!Array.isArray(batch)) throw new Error('更新列表格式错误');
    rows.push(...batch);
    if (batch.length < 100) return chooseRelease(rows, platform, arch);
  }
  throw new Error('更新列表过长，已停止自动选择');
}
module.exports = { chooseRelease, resolveRelease };
