const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

// Only these local programs are offered. The renderer never supplies a filesystem path.
const starters = new Map([
  ["fractal", ["fractal"]], ["camera", ["camera"]], ["slits", ["slits"]], ["finale", ["finale"]], ["light", ["light"]],
  ["sine", ["sine"]], ["knot", ["knot"]], ["orbit", ["orbit"]],
  ["orbit11", ["orbit", 1, 1]], ["orbit54", ["orbit", 5, 4]]
]);
function starterCode(key, blank) {
  if (key === undefined || key === "blank") return blank;
  if (!starters.has(key)) throw new Error("找不到所选模板，请重新选择。");
  const [file, a, b] = starters.get(key);
  let code = fs.readFileSync(path.join(__dirname, "starters", file + ".py"), "utf8");
  if (a) {
    code = code.replace("horizontal = ValueTracker(3)", "horizontal = ValueTracker(" + a + ")")
               .replace("vertical = ValueTracker(2)", "vertical = ValueTracker(" + b + ")");
  }
  return code;
}
function coverStarter(key, folder, code) {
  if (!starters.has(key)) return;
  const dir = path.join(folder, ".studio-preview");
  const devImage = path.join(__dirname, "..", "public", "starters", key+".png");
  const image = fs.readFileSync(fs.existsSync(devImage) ? devImage : path.join(__dirname, "..", "dist", "starters", key+".png"));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "project-cover.png"), image);
  const signature = crypto.createHash("sha256").update(code).digest("hex");
  fs.writeFileSync(path.join(dir, "cover-status.json"), JSON.stringify({ signature, at:new Date().toISOString() }));
}
function storageIssue(userData, platform = process.platform, read = fs.statfsSync, lightweight = false) {
  if (platform !== "darwin") return "";
  try {
    const free = Math.min(...[userData, os.tmpdir()].map(p => {
      const info = read(p);
      return info.bavail * info.bsize / 1024 ** 3;
    }));
    const minimum = lightweight ? 4 : 16;
    if (free >= 0 && free < minimum) {
      const task = lightweight ? "轻量渲染" : "预览和导出";
      return "磁盘剩余 " + (Math.floor(free*10)/10).toFixed(1) + " GiB，" + task + "需至少 " + minimum + " GiB。";
    }
  } catch { /* The render guard continues to monitor storage while the job runs. */ }
  return "";
}
module.exports = { starterCode, coverStarter, storageIssue, starters };
