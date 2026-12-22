const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const OWNER = "3b1b";
const REPOSITORY = "videos";
const REF = "master";
const API_ROOT = `https://api.github.com/repos/${OWNER}/${REPOSITORY}`;
const RAW_ROOT = `https://raw.githubusercontent.com/${OWNER}/${REPOSITORY}/${REF}`;
const MANIM_CAIRO_RAW = "https://raw.githubusercontent.com/3b1b/manim/cairo-backend";
const ALLOWED_ASSET_EXTENSIONS = [".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".obj", ".mtl", ".wav", ".mp3"];
const TRANSPARENT_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/6H3QWQAAAABJRU5ErkJggg==", "base64");
const PI_PLACEHOLDER_MARKER = 'data-manim-studio-placeholder="pi-v2"';
const OFFICIAL_ASSET_ALIASES = {
  EarthTextureMap: "https://upload.wikimedia.org/wikipedia/commons/thumb/4/4d/Whole_world_-_land_and_oceans.jpg/1280px-Whole_world_-_land_and_oceans.jpg",
  NightEarthTextureMap: "https://upload.wikimedia.org/wikipedia/commons/thumb/b/ba/The_earth_at_night.jpg/1280px-The_earth_at_night.jpg",
};
const ongoingResolutions = new Map();

function githubHeaders() {
  return {
    Accept: "application/vnd.github+json",
    "User-Agent": "Manim-Studio/3b1b-importer",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

async function fetchChecked(url, kind = "GitHub") {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch(url, { headers: githubHeaders(), signal: AbortSignal.timeout(45000) });
      if (response.ok) return response;
      if (response.status < 500 && response.status !== 429) throw new Error(`${kind} 返回 ${response.status}：${response.statusText}`);
      lastError = new Error(`${kind} 返回 ${response.status}：${response.statusText}`);
    } catch (error) { lastError = error; }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** attempt)));
  }
  throw new Error(`${kind}连接失败：${lastError?.message || String(lastError)}`);
}

async function githubJson(apiPath) {
  return (await fetchChecked(`${API_ROOT}${apiPath}${apiPath.includes("?") ? "&" : "?"}ref=${REF}`)).json();
}

function parseVideosUrl(input) {
  const raw = String(input || "").trim() || "https://github.com/3b1b/videos";
  let url;
  try { url = new URL(raw); } catch { throw new Error("请输入有效的 GitHub 链接。"); }
  if (url.hostname.toLowerCase() !== "github.com") throw new Error("目前只支持 github.com/3b1b/videos。");
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0]?.toLowerCase() !== OWNER || parts[1]?.toLowerCase() !== REPOSITORY) throw new Error("目前只支持官方 3b1b/videos 仓库。");
  let repoParts = parts.slice(2);
  if (["tree", "blob"].includes(repoParts[0])) repoParts = repoParts.slice(2);
  const yearIndex = repoParts.findIndex((part) => /^_20\d{2}$/.test(part));
  const year = yearIndex >= 0 ? repoParts[yearIndex] : null;
  const project = yearIndex >= 0 ? repoParts[yearIndex + 1] || null : null;
  const entry = yearIndex >= 0 && repoParts.length > yearIndex + 2 ? repoParts.slice(yearIndex + 2).join("/") : null;
  return { year, project, entry };
}

function safeSegment(value, label) {
  const segment = String(value || "");
  if (!segment || segment === "." || segment === ".." || /[\\/:*?"<>|\x00-\x1f]/.test(segment)) throw new Error(`${label}无效。`);
  return segment;
}

async function listDirectory(repoPath = "") {
  const encoded = repoPath.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  const result = await githubJson(`/contents/${encoded}`);
  if (!Array.isArray(result)) throw new Error("GitHub 返回的目录结构无效。");
  return result;
}

async function listCatalog(input) {
  const parsed = parseVideosUrl(input);
  const root = await listDirectory();
  const years = root.filter((item) => item.type === "dir" && /^_20\d{2}$/.test(item.name)).map((item) => item.name).sort().reverse();
  const selectedYear = parsed.year && years.includes(parsed.year) ? parsed.year : years[0] || null;
  const yearItems = selectedYear ? await listDirectory(selectedYear) : [];
  const projects = yearItems.filter((item) => item.type === "dir" && !item.name.startsWith(".")).map((item) => item.name).sort();
  const selectedProject = parsed.project && projects.includes(parsed.project) ? parsed.project : null;
  const sourceFiles = selectedProject ? await listPythonFiles(`${selectedYear}/${selectedProject}`) : [];
  return { repository: `${OWNER}/${REPOSITORY}`, years, projects, selectedYear, selectedProject, sourceFiles, selectedEntry: parsed.entry };
}

async function listYear(year) {
  safeSegment(year, "年份");
  if (!/^_20\d{2}$/.test(year)) throw new Error("年份目录无效。");
  const entries = await listDirectory(year);
  return entries.filter((item) => item.type === "dir" && !item.name.startsWith(".")).map((item) => item.name).sort();
}

async function walkFiles(repoPath, output = []) {
  const entries = await listDirectory(repoPath);
  for (const entry of entries) {
    if (entry.type === "dir") await walkFiles(entry.path, output);
    else if (entry.type === "file" && entry.download_url) output.push({ path: entry.path, downloadUrl: entry.download_url, apiUrl: entry.url, size: entry.size || 0 });
  }
  return output;
}

async function listPythonFiles(repoPath) {
  const files = await walkFiles(repoPath);
  return files.filter((file) => file.path.toLowerCase().endsWith(".py")).map((file) => file.path.slice(repoPath.length + 1)).sort((a, b) => {
    const score = (name) => /^(main|part\d*|chapter\d*)\.py$/i.test(path.basename(name)) ? 0 : /supplements?\.py$/i.test(path.basename(name)) ? 2 : 1;
    return score(a) - score(b) || a.localeCompare(b);
  });
}

function humanizeIdentifier(value) {
  return String(value || "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

function sceneBlocks(source) {
  const matches = [...String(source || "").matchAll(/^class\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*:/gm)];
  return matches.map((match, index) => ({
    name: match[1],
    base: match[2].trim(),
    body: source.slice(match.index, matches[index + 1]?.index ?? source.length),
    originalIndex: index,
  }));
}

function classifyScene(scene) {
  const text = `${scene.name} ${scene.base} ${scene.body}`;
  const isEnd = /EndScreen|Credits|Thumbnail|TitleCard|Patreon/i.test(text);
  const isDialogue = /TeacherStudentsScene|PiCreatureScene|\.says\(|change_students|teacher|students/i.test(text);
  const isCode = /CodeSnippet|Code\(|programmer|ExternallyAnimatedScene/i.test(text);
  const isTransition = /Transition|Pause|WaitWhat|Words|Write[A-Z]|SimpleImplies/i.test(scene.name);
  const mathSignals = (text.match(/\b(?:NumberPlane|Axes|ThreeDAxes|Vector|VectorField|Surface|Sphere|Graph|Matrix|Tex|DecimalNumber|ComplexPlane)\b/g) || []).length;
  const animationSignals = (scene.body.match(/self\.play\s*\(/g) || []).length;
  let category = "teaching";
  if (isEnd) category = "ending";
  else if (isDialogue) category = "dialogue";
  else if (isCode) category = "supplement";
  else if (isTransition && mathSignals === 0) category = "transition";
  const categoryLabels = { teaching: "核心教学", dialogue: "人物对白", supplement: "补充素材", transition: "过场说明", ending: "片尾/封面" };
  const baseScore = { teaching: 72, dialogue: 38, supplement: 45, transition: 27, ending: 10 }[category];
  const score = Math.max(1, Math.min(99, baseScore + Math.min(16, mathSignals * 3) + Math.min(10, animationSignals)));
  const subject = humanizeIdentifier(scene.name);
  const detail = mathSignals > 0
    ? `包含 ${mathSignals} 处数学图形或公式构造，用于${category === "teaching" ? "讲解主要概念" : "辅助说明"}。`
    : category === "dialogue" ? "以角色对白和提问为主，通常用于引入、停顿或串联内容。"
      : category === "ending" ? "用于封面、鸣谢或片尾，不属于主要教学动画。"
        : category === "supplement" ? "代码、外部画面或补充镜头，通常需要结合前后内容理解。"
          : "短标题或承接镜头，用于连接相邻教学段落。";
  return { name: scene.name, title: subject, category, categoryLabel: categoryLabels[category], importance: score, summary: detail, originalIndex: scene.originalIndex, base: scene.base };
}

function analyzeSource({ year, project, entry, source }) {
  const scenes = sceneBlocks(source).map(classifyScene).sort((left, right) => right.importance - left.importance || left.originalIndex - right.originalIndex);
  const counts = scenes.reduce((result, scene) => ({ ...result, [scene.category]: (result[scene.category] || 0) + 1 }), {});
  return {
    id: `${year}/${project}/${entry}`,
    year,
    project,
    entry,
    title: humanizeIdentifier(project),
    summary: `共识别 ${scenes.length} 个场景，其中 ${counts.teaching || 0} 个主要教学场景、${counts.dialogue || 0} 个人物对白场景。`,
    analyzer: "rules",
    analyzedAt: new Date().toISOString(),
    sourceHash: crypto.createHash("sha256").update(source).digest("hex"),
    scenes,
    source: source.slice(0, 120000),
  };
}

async function inspectProject(year, project, entry) {
  safeSegment(year, "年份");
  safeSegment(project, "项目目录");
  const repoRoot = `${year}/${project}`;
  const files = await listPythonFiles(repoRoot);
  const selectedEntry = entry && files.includes(entry) ? entry : files[0];
  if (!selectedEntry) throw new Error("这个项目没有可分析的 Python 场景文件。");
  const encoded = `${repoRoot}/${selectedEntry}`.split("/").map(encodeURIComponent).join("/");
  const source = await (await fetchChecked(`${RAW_ROOT}/${encoded}`, "源码分析")).text();
  return analyzeSource({ year, project, entry: selectedEntry, source });
}

async function downloadTo(url, target, apiUrl = null) {
  if (fs.existsSync(target) && fs.statSync(target).size > 0) return;
  let data;
  try {
    const response = await fetchChecked(url, "资源下载");
    data = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (!apiUrl) throw error;
    const fallback = await (await fetchChecked(apiUrl, "GitHub 内容接口")).json();
    if (!fallback.content || fallback.encoding !== "base64") throw error;
    data = Buffer.from(fallback.content.replace(/\s/g, ""), "base64");
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.download`;
  fs.writeFileSync(temporary, data);
  fs.renameSync(temporary, target);
}

async function downloadFiles(files, destinationRoot, stripPrefix = "") {
  let downloaded = 0;
  const queue = [...files];
  const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (queue.length) {
      const file = queue.shift();
      const relative = stripPrefix && file.path.startsWith(`${stripPrefix}/`) ? file.path.slice(stripPrefix.length + 1) : file.path;
      await downloadTo(file.downloadUrl, path.join(destinationRoot, ...relative.split("/")), file.apiUrl);
      downloaded += 1;
    }
  });
  await Promise.all(workers);
  return downloaded;
}

function pythonFiles(root) {
  const result = [];
  const visit = (folder) => {
    if (!fs.existsSync(folder)) return;
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "__pycache__") continue;
      const target = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(target);
      else if (entry.name.toLowerCase().endsWith(".py")) result.push(target);
    }
  };
  visit(root);
  return result;
}

function unique(values) { return [...new Set(values.filter(Boolean))]; }

function dependencySignature(scan) {
  return crypto.createHash("sha256").update(JSON.stringify(scan)).digest("hex");
}

function constructorCalls(source) {
  const calls = [];
  const opener = /\b(ImageMobject|SVGMobject|TexturedSurface|Sound)\s*\(/g;
  for (const match of source.matchAll(opener)) {
    const start = (match.index || 0) + match[0].length;
    let depth = 1;
    let quote = "";
    let escaped = false;
    let index = start;
    for (; index < source.length && index < start + 4000; index += 1) {
      const char = source[index];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = "";
        continue;
      }
      if (char === '"' || char === "'") quote = char;
      else if (char === "(") depth += 1;
      else if (char === ")" && --depth === 0) break;
    }
    if (depth === 0) calls.push({ kind: match[1], body: source.slice(start, index) });
  }
  return calls;
}

function scanSourceText(sources) {
  const piModes = [];
  for (const match of sources.matchAll(/(?:mode\s*=\s*|\.change\(\s*)["']([\w-]+)["']/g)) piModes.push(match[1]);
  if (/\b(?:PiCreature|Randolph|Mortimer|PiCreatureScene|TeacherStudentsScene)\b/.test(sources)) piModes.push("plain");
  const assets = [];
  for (const call of constructorCalls(sources)) {
    const limit = call.kind === "TexturedSurface" ? 2 : 1;
    const literals = [...call.body.matchAll(/([rRuUbBfF]*)["']([^"'\n]+)["']/g)].filter((item) => {
      if (/f/i.test(item[1])) return false;
      const before = call.body.slice(0, item.index).trimEnd();
      const after = call.body.slice((item.index || 0) + item[0].length).trimStart();
      return !before.endsWith("+") && !after.startsWith("+");
    }).slice(0, limit).map((item) => item[2]);
    for (const literal of literals) if (!/[{}\\]/.test(literal) && !literal.startsWith("#")) assets.push(literal);
  }
  return { piModes: unique(piModes).sort(), assets: unique(assets).sort() };
}

function scanSourceDependencies(projectRoot) {
  return scanSourceText(pythonFiles(projectRoot).map((file) => fs.readFileSync(file, "utf8")).join("\n"));
}

function missingDependenciesForScene(projectRoot, sceneName, report = readDependencyReport(projectRoot)) {
  if (!report?.missing?.length || !sceneName) return report?.missing || [];
  try {
    const source = fs.readFileSync(path.join(projectRoot, "scene.py"), "utf8");
    const escaped = String(sceneName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const startMatch = new RegExp(`^class\\s+${escaped}\\s*\\(`, "m").exec(source);
    if (!startMatch) return report.missing;
    const tail = source.slice(startMatch.index);
    const nextClass = /\nclass\s+[A-Za-z_]\w*\s*\(/g;
    nextClass.lastIndex = 1;
    const nextMatch = nextClass.exec(tail);
    const scan = scanSourceText(nextMatch ? tail.slice(0, nextMatch.index) : tail);
    const pi = new Set(scan.piModes);
    const assets = new Set(scan.assets);
    return report.missing.filter((item) => item.kind === "pi-creature" ? pi.has(item.name) : assets.has(item.name));
  } catch { return report.missing; }
}

function findLocalAsset(projectRoot, requested) {
  const needle = path.basename(requested).toLowerCase();
  const needleStem = path.parse(needle).name;
  const extensions = path.extname(needle) ? [""] : ALLOWED_ASSET_EXTENSIONS;
  const stack = [projectRoot];
  while (stack.length) {
    const folder = stack.pop();
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const target = path.join(folder, entry.name);
      if (entry.isDirectory()) stack.push(target);
      else {
        const candidate = entry.name.toLowerCase();
        if (candidate === needle || extensions.some((ext) => candidate === `${needleStem}${ext}`)) return target;
      }
    }
  }
  return null;
}

async function repositoryAssetIndex() {
  const sources = [
    { api: `${API_ROOT}/git/trees/${REF}?recursive=1`, raw: RAW_ROOT, label: "3b1b/videos", contentsApi: `${API_ROOT}/contents/` },
    { api: "https://api.github.com/repos/3b1b/manim/git/trees/cairo-backend?recursive=1", raw: MANIM_CAIRO_RAW, label: "3b1b/manim:cairo-backend", contentsApi: "https://api.github.com/repos/3b1b/manim/contents/" },
  ];
  const results = await Promise.all(sources.map(async (source) => {
    try {
      const data = await (await fetchChecked(source.api)).json();
      return (data.tree || []).filter((item) => item.type === "blob" && ALLOWED_ASSET_EXTENSIONS.includes(path.extname(item.path).toLowerCase())).map((item) => ({ ...source, path: item.path }));
    } catch { return []; }
  }));
  return results.flat();
}

function bestAssetMatch(index, requested) {
  const requestedName = path.basename(requested).toLowerCase();
  const requestedStem = path.parse(requestedName).name;
  return index.find((item) => path.basename(item.path).toLowerCase() === requestedName)
    || index.find((item) => path.parse(path.basename(item.path).toLowerCase()).name === requestedStem)
    || null;
}

function importedAssetTarget(projectRoot, requested, extension = "") {
  const requestedExtension = path.extname(requested) || extension;
  const folder = requestedExtension.toLowerCase() === ".svg" ? path.join("images", "vector") : path.join("images", "raster");
  return path.join(projectRoot, folder, `${path.parse(path.basename(requested)).name}${requestedExtension}`);
}

function piCreaturePlaceholderSvg(mode = "plain") {
  const safeMode = String(mode).replace(/[&<>"']/g, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240" ${PI_PLACEHOLDER_MARKER} data-mode="${safeMode}">
  <!-- The element order intentionally matches custom/characters/pi_creature.py (Figma layout). -->
  <path d="M92 61 C103 51 115 48 126 50" fill="none" stroke="#111" stroke-width="4"/>
  <path d="M194 50 C205 48 217 51 228 61" fill="none" stroke="#111" stroke-width="4"/>
  <path d="M103 83 C103 64 114 52 128 52 C142 52 153 64 153 83 C153 102 142 114 128 114 C114 114 103 102 103 83 Z" fill="#fff"/>
  <path d="M83 133 C76 139 73 148 75 157" fill="none" stroke="#58c4dd" stroke-width="5"/>
  <path d="M237 133 C244 139 247 148 245 157" fill="none" stroke="#58c4dd" stroke-width="5"/>
  <path d="M157 56 C159 52 161 52 163 56 L163 61 L157 61 Z" fill="#58c4dd"/>
  <path d="M167 83 C167 64 178 52 192 52 C206 52 217 64 217 83 C217 102 206 114 192 114 C178 114 167 102 167 83 Z" fill="#fff"/>
  <path d="M154 119 C158 116 162 116 166 119 L164 124 L156 124 Z" fill="#58c4dd"/>
  <path d="M120 82 C120 76 124 72 130 72 C136 72 140 76 140 82 C140 88 136 92 130 92 C124 92 120 88 120 82 Z" fill="#111"/>
  <path d="M180 82 C180 76 184 72 190 72 C196 72 200 76 200 82 C200 88 196 92 190 92 C184 92 180 88 180 82 Z" fill="#111"/>
  <path d="M74 176 C78 137 99 116 132 111 L148 111 L137 176 L119 176 L115 216 L86 216 L94 176 Z M172 111 L188 111 C221 116 242 137 246 176 L226 176 L234 216 L205 216 L201 176 L183 176 Z M148 111 L172 111 L182 176 L138 176 Z" fill="#58c4dd"/>
  <path d="M137 138 C149 148 171 148 183 138 C178 160 142 160 137 138 Z" fill="#111"/>
</svg>`;
}

function hasCompatiblePiStructure(filePath) {
  try {
    const svg = fs.readFileSync(filePath, "utf8");
    if (svg.includes(PI_PLACEHOLDER_MARKER)) return true;
    return (svg.match(/<(?:path|circle|ellipse|rect|polygon|polyline)\b/gi) || []).length >= 12;
  } catch { return false; }
}

function writePiCreaturePlaceholder(target, mode) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, piCreaturePlaceholderSvg(mode), "utf8");
}

async function resolveDependenciesImpl(projectRoot, options = {}) {
  const manifestPath = path.join(projectRoot, ".studio", "dependencies.json");
  const previousReport = readDependencyReport(projectRoot);
  const previouslyApprovedPlaceholders = new Set((previousReport?.placeholders || [])
    .filter((item) => item.kind === "pi-creature")
    .map((item) => item.name));
  const scan = scanSourceDependencies(projectRoot);
  const resolved = [];
  const missing = [];
  const placeholders = [];
  const piRoot = path.join(projectRoot, "images", "pi_creature", "svg");
  await Promise.all(scan.piModes.map(async (mode) => {
    const target = path.join(piRoot, `${mode}.svg`);
    if (previouslyApprovedPlaceholders.has(mode)) {
      if (!hasCompatiblePiStructure(target)) writePiCreaturePlaceholder(target, mode);
      placeholders.push({ kind: "pi-creature", name: mode, target: path.relative(projectRoot, target), placeholder: true });
      return;
    }
    if (fs.existsSync(target) && hasCompatiblePiStructure(target)) { resolved.push({ kind: "pi-creature", name: mode, source: "cache" }); return; }
    try {
      await downloadTo(`https://www.3blue1brown.com/images/pi-creatures/${encodeURIComponent(mode)}.svg`, target);
      if (!hasCompatiblePiStructure(target)) throw new Error("Pi creature SVG structure is incompatible");
      resolved.push({ kind: "pi-creature", name: mode, source: "3blue1brown.com" });
    } catch {
      missing.push({ kind: "pi-creature", name: mode, target: path.relative(projectRoot, target) });
    }
  }));
  let assetIndex = null;
  for (const requested of scan.assets) {
    if (findLocalAsset(projectRoot, requested)) { resolved.push({ kind: "asset", name: requested, source: "project" }); continue; }
    const alias = OFFICIAL_ASSET_ALIASES[requested];
    if (alias) {
      const aliasExtension = path.extname(new URL(alias).pathname) || ".jpg";
      const target = importedAssetTarget(projectRoot, requested, aliasExtension);
      try {
        await downloadTo(alias, target);
        resolved.push({ kind: "asset", name: requested, source: "3b1b/manim official example" });
        continue;
      } catch {}
    }
    try { assetIndex ||= await repositoryAssetIndex(); } catch { assetIndex = []; }
    const repoMatch = bestAssetMatch(assetIndex, requested);
    if (repoMatch) {
      const target = importedAssetTarget(projectRoot, requested, path.extname(repoMatch.path));
      try {
        const encodedPath = repoMatch.path.split("/").map(encodeURIComponent).join("/");
        const refQuery = repoMatch.label.includes("cairo") ? "?ref=cairo-backend" : `?ref=${REF}`;
        await downloadTo(`${repoMatch.raw}/${encodedPath}`, target, `${repoMatch.contentsApi}${encodedPath}${refQuery}`);
        resolved.push({ kind: "asset", name: requested, source: `${repoMatch.label}/${repoMatch.path}` });
        continue;
      } catch {}
    }
    missing.push({ kind: "asset", name: requested, target: path.relative(projectRoot, importedAssetTarget(projectRoot, requested)) });
  }
  if (options.placeholders && missing.length) {
    for (const item of missing) {
      const target = path.join(projectRoot, item.target);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (item.kind === "pi-creature") writePiCreaturePlaceholder(target, item.name);
      else if (path.extname(target).toLowerCase() === ".svg") fs.writeFileSync(target, '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="#252526"/><text x="50%" y="50%" fill="#f0f0f0" text-anchor="middle" font-family="sans-serif" font-size="28">Missing asset</text></svg>', "utf8");
      else fs.writeFileSync(path.extname(target) ? target : `${target}.png`, TRANSPARENT_PNG);
      item.placeholder = true;
    }
  }
  const report = { version: 2, checkedAt: new Date().toISOString(), scanSignature: dependencySignature(scan), resolved, missing: options.placeholders ? [] : missing, placeholders: placeholders.concat(options.placeholders ? missing : []) };
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(report, null, 2), "utf8");
  return report;
}

async function resolveDependencies(projectRoot, options = {}) {
  const key = `${path.resolve(projectRoot)}:${Boolean(options.placeholders)}`;
  if (ongoingResolutions.has(key)) return ongoingResolutions.get(key);
  const run = resolveDependenciesImpl(projectRoot, options).finally(() => ongoingResolutions.delete(key));
  ongoingResolutions.set(key, run);
  return run;
}

function studioConfig(projectRoot) {
  const normalized = projectRoot.replace(/\\/g, "/");
  return `directories:\n  mirror_module_path: true\n  removed_mirror_prefix: "${normalized}/"\n  base: "${normalized}/"\n  subdirs:\n    raster_images: "images/raster"\n    vector_images: "images/vector"\n    pi_creature_images: "images/pi_creature/svg"\n    sounds: "sounds"\n    data: "data"\n    temporary_storage: ".studio/cache"\n`;
}

async function importProject({ year, project, entry }, destinationRoot, metadataWriter) {
  safeSegment(year, "年份");
  safeSegment(project, "项目目录");
  const repoRoot = `${year}/${project}`;
  const sourceFiles = await listPythonFiles(repoRoot);
  const selectedEntry = entry && sourceFiles.includes(entry) ? entry : sourceFiles[0];
  if (!selectedEntry) throw new Error("这个视频目录中没有可导入的 Python 场景文件。");
  const projectFiles = await walkFiles(repoRoot);
  const commonFiles = await walkFiles("custom");
  await downloadFiles(projectFiles, destinationRoot);
  await downloadFiles(commonFiles, destinationRoot);
  const sharedImport = await githubJson("/contents/manim_imports_ext.py");
  await downloadTo(sharedImport.download_url, path.join(destinationRoot, "manim_imports_ext.py"), sharedImport.url);
  const entryPath = path.join(destinationRoot, ...repoRoot.split("/"), ...selectedEntry.split("/"));
  fs.copyFileSync(entryPath, path.join(destinationRoot, "scene.py"));
  fs.writeFileSync(path.join(destinationRoot, "custom_config.yml"), studioConfig(destinationRoot), "utf8");
  const metadata = { source: { provider: "github", repository: `${OWNER}/${REPOSITORY}`, ref: REF, path: repoRoot, entry: selectedEntry, url: `https://github.com/${OWNER}/${REPOSITORY}/tree/${REF}/${repoRoot}` }, importedAt: new Date().toISOString() };
  metadataWriter(metadata);
  const dependencies = await resolveDependencies(destinationRoot);
  return { sourceFiles, selectedEntry, downloadedFiles: projectFiles.length + commonFiles.length + 1, dependencies };
}

function readDependencyReport(projectRoot) {
  try { return JSON.parse(fs.readFileSync(path.join(projectRoot, ".studio", "dependencies.json"), "utf8")); }
  catch { return null; }
}

function dependenciesNeedRefresh(projectRoot) {
  const report = readDependencyReport(projectRoot);
  if (!report) {
    try {
      const scene = fs.readFileSync(path.join(projectRoot, "scene.py"), "utf8");
      return /from\s+manim_imports_ext\s+import/.test(scene) && fs.existsSync(path.join(projectRoot, "custom"));
    } catch { return false; }
  }
  if (report.scanSignature !== dependencySignature(scanSourceDependencies(projectRoot))) return true;
  return (report.placeholders || []).some((item) => item.kind === "pi-creature"
    && !hasCompatiblePiStructure(path.join(projectRoot, item.target || path.join("images", "pi_creature", "svg", `${item.name}.svg`))));
}

module.exports = { parseVideosUrl, listCatalog, listYear, listPythonFiles, analyzeSource, inspectProject, importProject, resolveDependencies, readDependencyReport, dependenciesNeedRefresh, missingDependenciesForScene, scanSourceDependencies, piCreaturePlaceholderSvg, hasCompatiblePiStructure };
