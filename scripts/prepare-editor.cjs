const fs = require("node:fs");
const path = require("node:path");
const {createRequire} = require("node:module");
const fromReact = createRequire(require.resolve("@monaco-editor/react"));
const root = fromReact.resolve.paths("monaco-editor").map(p=>path.join(p,"monaco-editor")).find(p=>fs.existsSync(path.join(p,"min/vs")));
const dest = path.resolve(__dirname,"../public/monaco");
fs.mkdirSync(dest,{recursive:true});
fs.cpSync(path.join(root,"min/vs"),path.join(dest,"vs"),{recursive:true});
for (const name of ["LICENSE","ThirdPartyNotices.txt"]) fs.copyFileSync(path.join(root,name),path.join(dest,name));

// Monaco 0.55 installs a WebKit clipboard pre-write on every document click
// and key press, including preview controls and synthetic events. Restrict
// this gesture workaround to genuine input inside the editor. Leave native
// copy/paste and explicit writeText() calls in place.
const api = fs.readdirSync(path.join(dest, "vs")).find(n => /^editor\.api-[^/]+\.js$/.test(n));
const file = path.join(dest, "vs", api);
const source = fs.readFileSync(file, "utf8");
const hook = 'installWebKitWriteTextWorkaround(){const e=()=>{';
if (source.split(hook).length !== 2) throw Error("Check Monaco clipboard handling before upgrading");
const scoped = 'installWebKitWriteTextWorkaround(){const e=event=>{if(!event.isTrusted||!event.target?.closest?.(".monaco-editor, .monaco-menu-container"))return;';
fs.writeFileSync(file, source.replace(hook, scoped));
