const test=require('node:test');
const assert=require('node:assert/strict');
const {resource,handle}=require('../electron/store_ui.cjs');
test('only bundled UI content and the four expected popups are exposed',async()=>{
 const origin='studio-ui://workbench';
 for(const name of ['index.html','assets/editor.js','monaco/vs/editor/editor.main.css','starters/knot.mp4'])
   assert.ok(resource(origin+'/dist/'+name));
 for(const name of ['gizmo','add_menu','tool_menu','floating_menu']){
   const response=await handle(new Request(origin+'/electron/'+name+'.html'));
   assert.equal(response.status,200);
   const csp=response.headers.get('Content-Security-Policy');
   assert.match(csp,/script-src 'self' 'sha256-/);
   assert.ok(!csp.includes('unsafe-eval'));
   assert.match(csp,/frame-ancestors 'none'/);
 }
});
test('renderer cannot request project source, packaged application code or credentials',async()=>{
 for(const addr of ['studio-ui://external/dist/index.html','https://workbench/dist/index.html','file:///private/test','studio-ui://workbench/electron/main.cjs','studio-ui://workbench/package.json','studio-ui://workbench/dist/%2E%2E%2Fprivate.json','studio-ui://workbench/dist/custom.html','studio-ui://workbench/dist/.env','studio-ui://workbench/dist/model.py']){
   assert.equal(resource(addr),null);
 }
 const forbidden=await handle(new Request('studio-ui://workbench/electron/gizmo.html',{method:'POST'}));
 assert.equal(forbidden.status,404);
});
