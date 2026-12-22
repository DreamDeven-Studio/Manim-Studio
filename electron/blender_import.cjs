"use strict";

const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const run = promisify(execFile);

async function prepareBlenderImport({ project, directory, scene, source, fps, python, script, env }) {
  const entries = await fsp.readdir(directory, { withFileTypes: true });
  const pngs = entries.filter(entry => entry.isFile() && /\.png$/i.test(entry.name));
  if (!pngs.length) throw new Error("所选文件夹没有 PNG 帧。");

  const studio = path.join(project, ".studio");
  await fsp.mkdir(studio, { recursive: true });
  const stage = await fsp.mkdtemp(path.join(studio, "blender-import-"));
  const id = randomBytes(8).toString("hex");
  const target = path.join(studio, "assets", "blender", id);
  const asset = path.join(stage, "asset");
  try {
    const frames = path.join(asset, "frames");
    await fsp.mkdir(frames, { recursive: true });
    await fsp.writeFile(path.join(stage, "source.py"), source, "utf8");
    await fsp.writeFile(path.join(stage, "request.json"), JSON.stringify({ scene, id, fps }), "utf8");
    await fsp.writeFile(path.join(asset, "player.py"), fs.readFileSync(path.join(__dirname, "blender_clip.py")));
    // Normalize extension casing so Python and other machines see the same sequence.
    for (const { name } of pngs) {
      await fsp.copyFile(path.join(directory, name), path.join(frames, name.slice(0, -4) + ".png"), fs.constants.COPYFILE_EXCL);
    }
    const { stdout } = await run(python, [script, stage], {
      cwd: project, env, encoding: "utf8", timeout: 120000, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
    });
    const result = JSON.parse(stdout);
    if (!result.ok) throw new Error(result.message);
    const stagedScene = path.join(stage, "next.py");
    await fsp.writeFile(stagedScene, result.content, "utf8");

    return {
      ...result,
      commit(sceneFile) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.renameSync(asset, target);
        try {
          fs.renameSync(stagedScene, sceneFile);
        } catch (error) {
          fs.rmSync(target, { recursive: true, force: true });
          throw error;
        }
      },
      cleanup() {
        return fsp.rm(stage, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await fsp.rm(stage, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { prepareBlenderImport };
