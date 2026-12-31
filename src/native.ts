import mapping from './commands.json';

// A single native event subscription avoids missing the first frame during
// React StrictMode's subscribe/unsubscribe cycle.
type Handler = (data: any) => void;
type Native = {
  core: {invoke<T>(command:string, payload:unknown):Promise<T>},
  event: {listen(event:string, callback:(event:{payload:[string,unknown]})=>void):Promise<()=>void>}
};
const host:Native = (window as any).__TAURI__;
const subscriptions = new Map<string,Set<Handler>>();
function on(key:string,handler:Handler) {
  const group=subscriptions.get(key) ?? new Set<Handler>();
  subscriptions.set(key,group); group.add(handler);
  return ()=>{group.delete(handler)};
}
function emit(key:string,data:any) {
  for(const callback of subscriptions.get(key)??[])callback(data);
}
function invoke(op:string,...args:any[]):Promise<any> {
  return host.core.invoke("dispatch",{op,args}).catch(error=>{throw new Error(String(error))});
}
let popup:HTMLElement|undefined, timer=0, pinned=false, hovering=false;
let dismiss:(()=>void)|undefined;
function closeMenu(){
  clearTimeout(timer);popup?.remove();popup=undefined;pinned=false;hovering=false;
  const old=dismiss;dismiss=undefined;old?.();
}
function place(node:HTMLElement,bounds:any,w:number,h:number){
  closeMenu();popup=node;
  const width=Math.min(w,innerWidth-8),height=Math.min(h,innerHeight-8);
  const left=Math.min(innerWidth-width-4,Math.max(4,bounds.x??8));
  const top=Math.min(innerHeight-height-4,Math.max(4,(bounds.y??8)+(bounds.height??0)));
  Object.assign(node.style,{position:'fixed',zIndex:2147483640,left:left+'px',top:top+'px',width:width+'px',height:height+'px',border:'none',background:'#252526',boxShadow:'0 4px 16px #0006',borderRadius:'6px'});
  (document.querySelector('dialog[open]')||document.body).appendChild(node);
}
function scheduleHide(){
  clearTimeout(timer);
  timer=window.setTimeout(()=>{if(!pinned&&!hovering)closeMenu()},240);
}
function popupMenu(type:'add'|'floating',payload:any={},pin=true){
  const node=document.createElement('iframe');
  node.title=type==='add'?'添加对象':'对象操作';
  const toolbar=payload.source==='toolbar';
  if(type==='add'&&!payload.mode)payload={...payload,mode:payload.target?'edit':'add'};
  (window as any).__studioPopup={
    onOpen:(fn:Handler)=>fn(payload),
    hover:(value:boolean)=>{if(toolbar){hovering=value;if(!value)scheduleHide()}},
    choose:(raw:string)=>{
      closeMenu();
      let kind=(toolbar||payload.source==='canvas-add')&&raw!=='tool:select'?raw.replace(/^tool:/,''):raw;
      if(kind.startsWith('tool:')){void invoke('set-interaction-mode',kind.slice(5));return}
      if(kind==='segment'&&payload.source==='canvas-add')kind='line';
      if(toolbar&&kind!=='camera_key'){
        void invoke('place-object',kind).then(result=>{if(!result.ok)emit('add-object-request',{...payload,kind})});
      }else emit('add-object-request',{...payload,kind});
    },
    action:(data:any)=>{
      emit('floating-menu-action',data);
      if(!['object-option','character-blink','character-mouth'].includes(data.action))closeMenu();
    },close:closeMenu,
  };
  node.src='./'+type+'_menu.html';
  place(node,payload,type==='add'?510:310,type==='add'?330:390);
  pinned=pin;
  return Promise.resolve({ok:true});
}
function quality(bounds:DOMRect,current:string){
  return new Promise<string|null>(resolve=>{
    const list=document.createElement('div');list.setAttribute('role','listbox');
    place(list,bounds,Math.max(92,bounds.width),112);dismiss=()=>resolve(null);
    Object.entries({low:'480p',medium:'720p',high:'1080p',ultra:'4K'}).forEach(([key,label])=>{
      const el=document.createElement('button');el.textContent=label;
      el.setAttribute('role','option');el.setAttribute('aria-selected',String(key===current));
      Object.assign(el.style,{display:'block',width:'100%',height:'28px',color:'#ececec',border:0,fontSize:'13px',background:key===current?'#465366':'transparent'});
      el.onclick=()=>{resolve(key);closeMenu()};el.onpointerenter=()=>el.focus();
      el.onkeydown=e=>{if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();const items=Array.from(list.children) as HTMLButtonElement[];items[(items.indexOf(el)+(e.key==='ArrowUp'?3:1))%4].focus()}};
      list.appendChild(el);if(key===current)el.focus();
    });
  });
}
window.addEventListener('pointerdown',event=>{if(popup&&!popup.contains(event.target as Node))closeMenu()},true);
window.addEventListener('keydown',event=>{if(event.key==='Escape'&&popup){event.stopPropagation();closeMenu()}},true);
window.addEventListener('resize',closeMenu);
const methods:Record<string,Function>={};
for(const [name,op] of Object.entries(mapping.actions))methods[name]=(...args:any[])=>invoke(op,...args);
for(const [name,key] of Object.entries(mapping.events))methods[name]=(fn:Handler)=>on(key,fn);
Object.assign(methods,{
  getSceneDuration:(source:string,scene:string)=>invoke('scene-duration',{source,scene}),
  showQualityMenu:quality,
  showToolMenu:(b:DOMRect,_mode:string,pin=false)=>popupMenu('add',{...b,world:[0,0,0],fixed:[0,0,0],target:null,mode:'add',source:'toolbar',focusSearch:pin},pin),
  scheduleToolMenuHide:scheduleHide,
  openAddMenu:(data:any)=>popupMenu('add',data),
  openFloatingMenu:(data:any)=>popupMenu('floating',data),
  closeFloatingMenu:closeMenu,
  updatePrepared:(id:string,state:any)=>invoke('update-prepared',id,state),
});
on('popup-add',data=>void popupMenu('add',data));
on('popup-floating',data=>void popupMenu('floating',data));
on('popup-dismiss',closeMenu);
let pickingProjects=false;
on('import-existing',async(key)=>{
  if(pickingProjects)return;
  pickingProjects=true;
  const update=(detail:any)=>window.dispatchEvent(new CustomEvent('studio-import-status',{detail}));
  update({busy:true});
  try{
    const operation=key==='import-py'?'import-source':key==='import-library'?'import-library':'import-existing';
    const result=await invoke(operation);
    if(result.ok)window.dispatchEvent(new CustomEvent('studio-imported',{detail:result.data}));
    update({busy:false, ...result});
  }catch(error){update({busy:false,ok:false,message:String(error)})}
  finally{pickingProjects=false}
});
let inputQueue:unknown[]=[];
let sending=false;
async function input(data:any) {
  if(data.type==='move'&&(inputQueue[inputQueue.length - 1] as any)?.type==='move')inputQueue.pop();
  if(inputQueue.length>128)inputQueue=[{type:'reset'}];
  inputQueue.push(data);
  if(sending)return;
  sending=true;
  try{while(inputQueue.length)await invoke('mac-input',inputQueue.splice(0))}
  finally{sending=false}
}
// AppKit positions traffic lights in points, independently of WKWebView zoom.
function syncTitlebar(scale:number) {
  document.documentElement.style.setProperty('--window-scale',String(1 / (scale || 1)));
}
methods.setUiZoom=async (factor:number)=>{
  const applied=await invoke('set-ui-zoom',factor);
  syncTitlebar(applied);
  return applied;
};
async function start(){
  syncTitlebar((await invoke('get-config')).uiZoom);
  await host.event.listen('studio',({payload:[key,data]})=>emit(key.replace(/^studio:/,''),data));
  const lang=await invoke('language',null,navigator.languages);
  Object.assign(window,{
    studioWindowAction:(action:string)=>invoke('window-action',action),
    studioPlatform:navigator.userAgent.includes('Windows')?'win32':'darwin',studioStore:false,studioLocalMode:true,studio:methods,
    studioLanguage:{initial:lang.language,select:(choice?:string)=>invoke('language',choice,navigator.languages)},
    studioMacPreview:{subscribe:(cb:Handler)=>on('mac-preview-frame',cb),acknowledge:(run:string,seq:number)=>invoke('mac-ack',run,seq),input},
    studioMenu:{subscribe:(cb:Handler)=>on('menu-command',cb),update:(state:any)=>invoke('menu-state',state)},
    studioDocument:{update:(state:any)=>invoke('document-state',state),onCloseSave:(fn:()=>Promise<any>)=>on('close-save',async id=>{
      let ok=false;try{ok=(await fn()).ok===true}finally{void invoke('close-saved',id,ok)}
    })},
    studioAudio:{load:(r:any)=>invoke('audio-load',r),save:(r:any,c:any)=>invoke('audio-save',r,c),add:(r:any,k:string,t:number)=>invoke('audio-add',r,k,t)},
    astereveWindow:{request:(op:string)=>invoke('window',op),subscribe:(cb:Handler)=>on('window-state',cb)},
  });
  await import('./main');
}
start().catch(err=>{
  document.body.innerText='Manim Studio 启动失败\n'+String(err);
  console.error(err);
});

let lastPointer={x:8,y:8};
window.addEventListener('pointerdown',ev=>{lastPointer={x:ev.clientX,y:ev.clientY}},true);
window.addEventListener('contextmenu',ev=>{
  if((ev.target as Element)?.closest?.('.viewport')){ev.preventDefault();lastPointer={x:ev.clientX,y:ev.clientY}}
});
on('context',async data=>{
  if(data.kind==='character'){
    void popupMenu('floating',{...data,target:data.name,...lastPointer});return;
  }
  const {buildContextMenu}=await import('./contextMenu');
  const node=buildContextMenu(data,emit,invoke,closeMenu);
  if(!node.childElementCount)return;
  place(node,lastPointer,236,node.childElementCount*29+8);
  node.querySelector('button')?.focus({preventScroll:true});
});
