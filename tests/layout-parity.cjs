// Serve dist on 127.0.0.1:16391. This checks React geometry with mocked host data, not native rendering.
const {chromium}=require("playwright-core"),assert=require("node:assert/strict");
(async()=>{
const b=await chromium.launch({executablePath:process.env.SHELL_CHROME,headless:true});
try{
for(const width of [1320,740,600]){
let last;
for (const os of ['Macintosh','Windows NT 10.0']){
const p=await b.newPage({viewport:{width,height:820},userAgent:'Mozilla/5.0 ('+os+') AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36'});
p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,420))});p.on('pageerror',e=>console.log('err',e.message.slice(0,130)));
await p.addInitScript(()=>{
const config={uiZoom:1,language:'zh-Hans',projectName:'积木运镜',runtimeReady:true,provider:'codex'};
const projects=['分形星云','积木运镜','李萨如曲线','粒子星球','三维三叶结','双缝干涉','圆与正弦','Welcome'].map((name,i)=>({name,updatedAt:'2026-12-30',createdAt:'2026-12-30',archived:false,thumbnail:'/starters/'+['fractal','camera','area','finale','knot','fractal','camera','area'][i]+'.png'}));
window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(_, {op,args})=>({
 'get-config':config,language:{language:'zh-Hans'},'runtime-inspect':{state:'ready'},'list-projects':{projects,trash:[],folders:[]},
 'startup-health':{ok:true},'get-app-version':'2.0.0-alpha.3','get-object-keyframes':{},'get-base-transforms':{},'list-fonts':[],
 'select-project':{ok:true,config,content:'from manimlib import *\nclass MainScene(Scene):\n    def construct(self): pass',scenes:['MainScene'],defaultScene:'MainScene',exports:[],starter:'camera',lastFrame:null},
 'list-exports':[], 'audio-load':[],'ce-film-inspect':{ok:true}
}[op]??[])}};
});
await p.goto('http://127.0.0.1:16391/');
await p.waitForSelector('.project-card',{timeout:5000}).catch(async e=>{console.log((await p.locator('body').innerText()).slice(0,140));throw e});
const layout=selectors=>p.evaluate(sels=>sels.map(s=>{const e=document.querySelector(s);if(!e)return null;let {x,y,width,height}=e.getBoundingClientRect();return [x,y,width,height].map(Math.round)}),selectors);
const tools=['.titlebar','.project-home','.project-hero-actions .primary-action','.project-tabs','.project-filters'];
const measure=async()=>layout([...tools,'.project-card','.project-thumb']);
const base=await measure();
assert.equal(await p.locator('.project-card').first().evaluate(e=>getComputedStyle(e).borderRadius),'2px');
assert.equal(base[0][3],44);assert.deepEqual(base[2].slice(2),[108,32]);
for(const i of [1,2,0]){await p.locator('.project-tabs button').nth(i).click();assert.deepEqual(await layout(tools),base.slice(0,5))}
const search=p.locator('.project-filters input');
await search.fill('zzz');await p.waitForSelector('.empty-projects',{timeout:2500});assert.deepEqual(await layout(tools),base.slice(0,5));await search.fill('');
await p.locator('.project-card').nth(1).click();
await p.waitForSelector('.dock-workspace',{timeout:3000}).catch(async e=>{console.log((await p.locator('body').innerText()).slice(-500));throw e});await p.waitForTimeout(450);
const editor=await layout(['.dock-workspace','.dock-rail','.viewport-slot','.viewport','.timeline-panel','.titlebar-actions','.win-controls']);
assert(editor.slice(0,5).every(Boolean));
console.log(width,os,JSON.stringify(base),JSON.stringify(editor));
if(last){assert.deepEqual(base,last.base);assert.deepEqual(editor.slice(0,5),last.editor.slice(0,5));assert(editor[5][0]+editor[5][2]<=editor[6][0]+1);assert(editor[6][0]+editor[6][2]<=width+1)}
else last={base,editor};
await p.close();
}
}
}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
