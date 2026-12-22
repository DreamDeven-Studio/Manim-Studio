const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const helpers = {};
const source = fs.readFileSync(path.join(__dirname, "../src/projectLibrary.ts"), "utf8");
new Function("exports", ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText)(helpers);

const scene = (name, extra) => ({ name, archived: false, updatedAt: "2026-01-01T00:00:00Z", ...extra });
const fixture = {
  folders: ["NS 方程", "空文件夹", "旧版"],
  folderSettings: {
    "NS 方程": { pinned: true, pinnedAt: 13 },
    "旧版": { archived: true },
  },
  projects: [
    scene("NS-04", { displayName: "速度场", folder: "NS 方程", order: 2 }),
    scene("NS-05", { displayName: "粒子", folder: "NS 方程", order: 1, updatedAt: "2026-04-01T00:00:00Z" }),
    scene("镜头10", { pinned: true, pinnedAt: 10, folder: "NS 方程" }),
    scene("镜头11", { pinned: true, pinnedAt: 15 }),
    scene("NS-03", { displayName: "归档粒子", folder: "NS 方程", archived: true }),
    scene("NS-02", { folder: "旧版", pinned: true, pinnedAt: 99 }),
    scene("NS-01", { folder: "旧版", archived: true, order: 1 }),
    scene("演示2", { order: 2, updatedAt: "2026-02-05T00:00:00Z" }),
    scene("演示11", { order: 1 }),
  ],
  trash: [{ name: "旧文件夹", kind: "folder", count: 2, id: "42" }, { name: "NS-04", id: "51" }],
};
const query = (value = "", tab = "active", folder = null, sort = "default") => helpers.projectBrowser(fixture, tab, folder, value, sort);
const keys = result => result.cards.map(card => card.key);
test("root orders pins across projects and folders, keeps chapter order and does not mutate input", () => {
  const original = structuredClone(fixture);
  const result = query();
  assert.deepEqual(keys(result), ["project:镜头11", "folder:NS 方程", "project:镜头10", "folder:空文件夹", "project:演示11", "project:演示2"]);
  assert.deepEqual(result.cards[1].scenes.map(item => item.name), ["NS-05", "NS-04", "镜头10"]);
  assert.deepEqual(fixture, original);
});
test("cross-folder search accepts reordered keywords, aliases, full-width numbers and case", () => {
  assert.deepEqual(keys(query(" 方程　速度  ｎｓ-０４ ")), ["project:NS-04"]);
  assert.deepEqual(keys(query("方程 粒子")), ["project:NS-05"]);
  assert.deepEqual(keys(query("镜头10")), ["project:镜头10"]);
  assert.deepEqual(keys(query("  \t　")), keys(query()));
  assert.deepEqual(keys(query("空文件夹")), ["folder:空文件夹"]);
});
test("archive membership is preserved for active groups, archived groups and individual chapters", () => {
  assert.deepEqual(keys(query("ns-0", "active")), ["project:NS-05", "project:NS-04"]);
  assert.deepEqual(keys(query("ns-0", "archived")), ["project:NS-02", "project:NS-01", "project:NS-03"]);
  assert.deepEqual(keys(query("", "archived")), ["folder:旧版", "project:NS-01", "project:NS-03"]);
  assert.deepEqual(keys(query("", "archived", "旧版")), ["project:NS-02"]);
  assert.deepEqual(keys(query("NS-05", "archived")), []);
});
test("folder searches stay scoped and preserve explicit chapter and pin order", () => {
  assert.deepEqual(keys(query("", "active", "NS 方程")), ["project:镜头10", "project:NS-05", "project:NS-04"]);
  assert.deepEqual(keys(query("演示", "active", "NS 方程")), []);
  assert.deepEqual(keys(query("NS-04", "active", "空文件夹")), []);
});
test("recent and numeric name sorting do not displace pins or change default order", () => {
  for (const sort of ["recent", "name"]) {
    const result = keys(query("", "active", null, sort));
    assert.deepEqual(result.slice(0, 3), keys(query()).slice(0, 3));
    assert.ok(result.indexOf("project:演示2") < result.indexOf("project:演示11"));
  }
  assert.equal(keys(query()).at(-1), "project:演示2");
});
test("trash searches by project or group name without mixing live cards", () => {
  assert.deepEqual(query("ns", "trash").trash.map(item => item.id), ["51"]);
  assert.deepEqual(query("文件夹", "trash").trash.map(item => item.id), ["42"]);
  assert.deepEqual(keys(query("", "trash")), []);
  assert.deepEqual(query("ns").trash, []);
});
test("folder and project names may match without collisions or duplicate pinned cards", () => {
  const list = { projects: [scene("几何", { folder: "几何", pinned: true })], trash: [] };
  const result = helpers.projectBrowser(list, "active", null, "几何", "default");
  assert.deepEqual(keys(result), ["project:几何", "folder:几何"]);
});
