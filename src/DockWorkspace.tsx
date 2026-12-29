import { ui } from "./i18n";
import {createPortal} from 'react-dom';
import {forwardRef,useState,useRef,useLayoutEffect,useEffect,useImperativeHandle,ReactNode} from 'react';
import {Files,Bot,Video,Code2,Clock3,MessageSquareText,X} from 'lucide-react';
import './dock-workspace.css';

export type PanelId='explorer'|'ai'|'exports'|'code'|'timeline'|'log'|'preview';
type Region='left'|'center'|'right'|'bottom'|'lower';
type Layout={groups:Record<Region,PanelId[]>;active:Partial<Record<Region,PanelId>>;closed:PanelId[];widths:number[];heights:number[]};
const regions:Region[]=['left','center','right','bottom','lower'];
const labels:Record<PanelId,string>={explorer:'资源管理器',ai:'动画助手',exports:'导出',code:'代码',timeline:'时间线',log:'运行日志',preview:'预览'};
const ids=Object.keys(labels) as PanelId[];
const icons={explorer:Files,ai:Bot,exports:Video,code:Code2,timeline:Clock3,log:MessageSquareText};
const initial=():Layout=>({groups:{left:['explorer','ai','exports'],center:['code'],right:['preview'],bottom:['timeline'],lower:['log']},active:{left:'ai',center:'code',right:'preview',bottom:'timeline',lower:'log'},closed:['explorer','exports'],widths:[23,39,38],heights:[27,12]});
function restore():Layout{try{const v=JSON.parse(localStorage.getItem('manim-dock-layout-v1')||'null');if(!v||!regions.every(r=>Array.isArray(v.groups?.[r]))||regions.flatMap(r=>v.groups[r]).sort().join()!==[...ids].sort().join()||!Array.isArray(v.closed)||v.closed.some((x:PanelId)=>!ids.includes(x)||x==='preview')||!v.active||!v.widths?.every((x:number)=>Number.isFinite(x)&&x>=10&&x<=80)||v.widths.length!==3||!v.heights?.every((x:number)=>Number.isFinite(x)&&x>=5&&x<=45)||v.heights.length!==2)return initial();regions.forEach(r=>{const open=v.groups[r].filter((id:PanelId)=>!v.closed.includes(id));const current=open.includes(v.active[r])?v.active[r]:open[0];v.closed=[...new Set([...v.closed,...open.filter((id:PanelId)=>id!==current&&id!=='preview')])];});return v;}catch{return initial();}}
export type DockHandle={open:(id:PanelId)=>void;toggle:(id:PanelId)=>void};
export const DockWorkspace=forwardRef<DockHandle,{panels:Record<PanelId,ReactNode>;onBusy:(busy:boolean)=>void;onPreviewVisible:(visible:boolean)=>void;focus?:boolean}>(({panels,onBusy,onPreviewVisible,focus},ref)=>{

 const [layout,setLayout]=useState(restore);const [drag,setDrag]=useState<PanelId|null>(null);const [resizing,setResizing]=useState(false);const root=useRef<HTMLDivElement>(null);const parking=useRef<HTMLDivElement>(null);const mounts=useRef<Partial<Record<Region,HTMLDivElement|null>>>({});
 // Stable portal containers preserve Monaco models, selection and component state when docking.
 const [hosts]=useState(()=>Object.fromEntries(ids.map(id=>{const el=document.createElement('div');el.className='dock-panel-host';el.dataset.panel=id;return[id,el]})) as Record<PanelId,HTMLDivElement>);
 const show=(id:PanelId)=>setLayout(l=>{const region=regions.find(r=>l.groups[r].includes(id))!;return{...l,closed:[...new Set([...l.closed.filter(x=>x!==id),...l.groups[region].filter(x=>x!==id&&x!=='preview')])],active:{...l.active,[region]:id}}});
 const close=(id:PanelId)=>{if(id!=='preview')setLayout(l=>({...l,closed:[...new Set([...l.closed,id])]}));};
 const toggle=(id:PanelId)=>layout.closed.includes(id)?show(id):close(id);
 useImperativeHandle(ref,()=>({open:show,toggle}));
 const members=(r:Region)=>layout.groups[r].filter(id=>!layout.closed.includes(id));
 const active=(r:Region)=>{const list=members(r);return list.includes(layout.active[r]!)?layout.active[r]:list[0]};
 useEffect(()=>{localStorage.setItem('manim-dock-layout-v1',JSON.stringify(layout));},[layout]);
 // Hidden WebKit views suspend animation frames. Do not leave a completed
 // dock operation marked busy after a background launch or minimization.
 useEffect(()=>{
   onBusy(true);if(drag||resizing)return;
   let second=0;
   const finish=()=>onBusy(false);
   const fallback=window.setTimeout(finish,160);
   const first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>{clearTimeout(fallback);finish()})});
   return()=>{clearTimeout(fallback);cancelAnimationFrame(first);cancelAnimationFrame(second)};
 },[drag,resizing,layout,focus,onBusy]);
 useEffect(()=>{onPreviewVisible(Boolean(focus)||regions.some(r=>active(r)==='preview'));},[layout,focus,onPreviewVisible]);
 useEffect(()=>()=>onBusy(false),[onBusy]);
 useLayoutEffect(()=>{ids.forEach(id=>{const r=regions.find(r=>layout.groups[r].includes(id))!;const parent=focus&&id==='preview'?mounts.current.right:mounts.current[r];const target=parent||parking.current;if(target&&hosts[id].parentElement!==target)target.appendChild(hosts[id]);hosts[id].hidden=focus?id!=='preview':active(r)!==id;});},[layout,focus,hosts]);
 useEffect(()=>{const cancel=(e:KeyboardEvent)=>{if(e.key==='Escape'){setDrag(null)}};window.addEventListener('keydown',cancel);const end=()=>setDrag(null);window.addEventListener('dragend',end);return()=>{window.removeEventListener('keydown',cancel);window.removeEventListener('dragend',end)}},[]);
 function dock(id:PanelId,r:Region){setLayout(l=>{const groups={...l.groups};regions.forEach(k=>groups[k]=l.groups[k].filter(x=>x!==id));groups[r]=[...groups[r],id];return{...l,groups,closed:[...new Set([...l.closed.filter(x=>x!==id),...groups[r].filter(x=>x!==id&&x!=='preview')])],active:{...l.active,[r]:id}}});setDrag(null);}
 function resize(e:React.PointerEvent,index:number,vertical=false){e.preventDefault();const box=root.current!.getBoundingClientRect(),start=vertical?e.clientY:e.clientX,base=vertical?layout.heights[index]:layout.widths[index];setResizing(true);const move=(event:PointerEvent)=>{const delta=(vertical?start-event.clientY:event.clientX-start)/(vertical?box.height:box.width)*100;setLayout(l=>{if(base+delta<4){const region=vertical?(index===0?"bottom":"lower"):(index===0?"left":"center");return{...l,closed:[...new Set([...l.closed,...l.groups[region].filter(id=>id!=="preview")])]}}if(vertical){const heights=[...l.heights];heights[index]=Math.max(5,Math.min(40,base+delta));return{...l,heights}}const widths=[...l.widths];widths[index]=Math.max(10,Math.min(65,base+delta));return{...l,widths}})};const end=()=>{setResizing(false);window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end)};window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);}
 return <div ref={root} className={`dock-workspace ${focus?'dock-focus':''} ${drag?'dock-dragging':''}`}>
  <nav className="dock-rail" aria-label={ui("面板快捷入口")}>{Object.entries(icons).map(([id,Icon])=><button key={id} title={ui(labels[id as PanelId])} aria-pressed={!layout.closed.includes(id as PanelId)} onClick={()=>toggle(id as PanelId)}><Icon size={21}/></button>)}</nav>
  <div className="dock-body">
  <div className="dock-grid" style={{gridTemplateColumns:focus?'0px 0px minmax(0,1fr)':(['left','center','right'] as Region[]).map((r,i)=>members(r).length?`minmax(${active(r)==='code'?'min(300px, 32vw)':'0px'},${layout.widths[i]}fr)`:'0px').join(' '),gridTemplateRows:`minmax(100px,1fr) ${!focus&&members('bottom').length?layout.heights[0]+'%':'0px'} ${!focus&&members('lower').length?layout.heights[1]+'%':'0px'}`}}>
  {regions.map((r,i)=><section className={`dock-group dock-${r}`} key={r} style={{display:focus?(r==='right'?undefined:'none'):(members(r).length?undefined:'none')}} onDragOver={e=>{if(drag){e.preventDefault();e.dataTransfer.dropEffect='move'}}} onDrop={e=>{if(drag){e.preventDefault();dock(drag,r)}}}>
   <header className="dock-tabs"><span className="dock-grip" draggable={!focus} aria-label={ui("拖动面板")} onDragStart={e=>{const id=active(r);if(!id)return;e.dataTransfer.setData("text/plain",id);e.dataTransfer.effectAllowed="move";setDrag(id)}}/><div className="dock-tab-list" role="tablist">{(focus?['preview'] as PanelId[]:active(r)?[active(r)!]:[]).map(id=><button key={id} role="tab" aria-selected={active(r)===id} draggable={!focus} onDragStart={e=>{e.dataTransfer.setData('text/plain',id);e.dataTransfer.effectAllowed='move';setDrag(id)}} onClick={()=>show(id)}>{ui(labels[id])}</button>)}</div>{active(r)!=='preview'&&!focus&&<button className="dock-close" title={`${ui("关闭")}${labels[active(r)!]}`} onClick={()=>close(active(r)!)}><X size={14}/></button>}</header>
   <div className="dock-mount" ref={el=>{mounts.current[r]=el}}/>
   {!focus&&(i<2?<div className="dock-resize vertical" role="separator" aria-label={ui("调整面板宽度")} onPointerDown={e=>resize(e,i)}/>:i>2?<div className="dock-resize horizontal" role="separator" aria-label={ui("调整面板高度")} onPointerDown={e=>resize(e,i-3,true)}/>:null)}
  </section>)}
  {drag&&<div className="dock-drop-targets">{(['left','right','bottom'] as Region[]).map(r=><div key={r} className={'dock-drop-'+r} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();e.stopPropagation();dock(drag,r)}}>{r==='left'?ui("停靠左侧"):r==='right'?ui("停靠右侧"):ui("停靠底部")}</div>)}<span>{ui("拖到面板内合并标签页")}</span></div>}
  </div></div><div ref={parking} hidden/>{ids.map(id=>createPortal(panels[id],hosts[id],id))}
 </div>;
});
