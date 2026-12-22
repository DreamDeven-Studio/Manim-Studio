'use strict';
const path=require('node:path');
const fs=require('node:fs');
const crypto=require('node:crypto');
const root=path.join(__dirname,'..');
const scheme='studio-ui';
const origin=scheme+'://workbench';
const popups=new Set(['gizmo.html','add_menu.html','floating_menu.html','tool_menu.html']);
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.ttf':'font/ttf','.mp4':'video/mp4','.json':'application/json','.txt':'text/plain'};
function resource(url){
 const u=new URL(url);
 if(u.protocol!==scheme+':' || u.host!=='workbench'||u.username||u.password)return null;
 const segments=decodeURIComponent(u.pathname.slice(1)).split('/');
 if(!segments.every(part=>/^[a-zA-Z0-9_.@+-]+$/.test(part)&&!part.startsWith('.')))return null;
 const [base,name]=segments;
 const ext=path.extname(segments.at(-1));
 if(!types[ext])return null;
 if(base==='electron'){
  if(segments.length!==2||!popups.has(name))return null;
 }else if(base!=='dist'||(ext==='.html'&&segments.join('/')!=='dist/index.html'))return null;
 return {file:path.join(root,...segments),mime:types[ext],popup:base==='electron'};
}
function load(win,file){
 const rel=path.relative(root,file);
 if(!resource(origin+'/'+rel))throw Error('Unknown Studio UI document');
 return win.loadURL(origin+'/'+rel);
}
async function handle(req){
 try{
  const r=resource(req.url);
  if(!r||!['GET','HEAD'].includes(req.method))return new Response(null,{status:404});
  const bytes=await fs.promises.readFile(r.file);
  const headers={'Content-Type':r.mime,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'};
  if(r.mime.startsWith('text/html')){
   const scripts=r.popup?[...bytes.toString().matchAll(/<script>([\s\S]*?)<\/script>/gi)].map(m=>"'sha256-"+crypto.createHash('sha256').update(m[1].replace(/\r\n?/g,'\n')).digest('base64')+"'"):[];
   headers['Content-Security-Policy']="default-src 'none'; script-src 'self' "+scripts.join(' ')+"; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data: studio-preview:; connect-src 'self' blob: data: studio-preview:; font-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
  }
  return new Response(req.method==='HEAD'?null:bytes,{headers});
 }catch{return new Response(null,{status:404});}
}
module.exports={scheme,resource,load,handle};
