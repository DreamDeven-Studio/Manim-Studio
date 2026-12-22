const fs = require("node:fs");
const path = require("node:path");
const {createRequire} = require("node:module");
const fromReact = createRequire(require.resolve("@monaco-editor/react"));
const root = fromReact.resolve.paths("monaco-editor").map(p=>path.join(p,"monaco-editor")).find(p=>fs.existsSync(path.join(p,"min/vs")));
const dest = path.resolve(__dirname,"../public/monaco");
fs.mkdirSync(dest,{recursive:true});
fs.cpSync(path.join(root,"min/vs"),path.join(dest,"vs"),{recursive:true});
for (const name of ["LICENSE","ThirdPartyNotices.txt"]) fs.copyFileSync(path.join(root,name),path.join(dest,name));
