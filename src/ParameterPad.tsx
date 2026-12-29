import { ui } from "./i18n";
import {useEffect,useRef,useState} from 'react';
type Parameter={name:string;label?:string;value:number;description?:string};
export default function ParameterPad({parameters,source,scene,start,commit,error}:{parameters:Parameter[];source:string;scene:string;start:()=>Promise<void>;commit:(before:string,after:string)=>Promise<void>;error:(s:string)=>void}){
 const [axes,setAxes]=useState(['','']),[values,setValues]=useState<number[]|null>(null),[busy,setBusy]=useState(false);
 const latest=useRef(source);latest.current=source;
 const gesture=useRef<{source:string;axes:Parameter[];values:number[];original:number[];ready:Promise<void>;queue:Promise<void>;done:boolean;cancelled:boolean}|null>(null);
 useEffect(()=>()=>{const g=gesture.current;if(g){g.cancelled=true;void finish(true);}},[]);
 const chosen=axes.map(name=>parameters.find(p=>p.name===name));
 const ranges=useRef<Record<string,number>>({});
 const span=(p:Parameter)=>ranges.current[p.name]??(ranges.current[p.name]=Math.max(1,Math.abs(p.value)*2));
 async function write(names:Parameter[],v:number[]){for(let i=0;i<2;i++){const r=await window.studio.workbenchExecute({action:'parameter',target:names[i].name,value:v[i]});if(!r.ok)throw Error(r.message);}}
 function move(e:React.PointerEvent<HTMLDivElement>){
  const g=gesture.current;if(!g||g.done)return;const r=e.currentTarget.getBoundingClientRect();
  const normalized=[Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),1-Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))];
  const next=g.axes.map((p,i)=>Math.round((normalized[i]*2-1)*span(p)*1000)/1000);g.values=next;setValues(next);
  g.queue=g.queue.then(async()=>{await g.ready;if(g.cancelled||g.values!==next)return;if(latest.current!==g.source)throw Error('代码已变化，请重新调节参数');await write(g.axes,next);});g.queue.catch(()=>{});
 }
 async function finish(cancel=false){const g=gesture.current;if(!g||g.done)return;g.done=true;setBusy(true);
  try{await g.ready;await g.queue;if(cancel||g.cancelled){await write(g.axes,g.original);return;}if(latest.current!==g.source)throw Error('代码已变化，参数修改未保存');await write(g.axes,g.values);
   let after=g.source;for(let i=0;i<2;i++){const p=await window.studio.workbenchPlan({action:'parameter',source:after,scene,target:g.axes[i].name,value:g.values[i]});if(!p.ok||!p.source)throw Error(p.message);after=p.source;}if(g.cancelled){await write(g.axes,g.original);return;}if(latest.current!==g.source)throw Error('代码已变化，参数修改未保存');await commit(g.source,after);
  }catch(e){try{await write(g.axes,g.original)}catch{}error(e instanceof Error?e.message:String(e));}finally{gesture.current=null;setBusy(false);setValues(null);}
 }
 return <details className="xy-parameter-control"><summary>{ui("二维参数联动")}</summary>
 <div className="xy-axis-pickers">{['横轴 X','纵轴 Y'].map((label,i)=><label key={label}>{ui(label)}<select aria-label={ui(label)+ui("参数")} disabled={busy||!!gesture.current} value={axes[i]} onChange={e=>setAxes(a=>a.map((v,j)=>j===i?e.target.value:v))}><option value="">{ui("选择参数")}</option>{parameters.filter(p=>p.name!==axes[1-i]).map(p=><option key={p.name} value={p.name}>{p.label||p.name}</option>)}</select></label>)}</div>
 {chosen.every(Boolean)&&<><div className="parameter-note">{ui("横向：")}{chosen[0]!.label||axes[0]} {" " + ui("· 纵向：")}{chosen[1]!.label||axes[1]}</div>
 <div className="position-pad" role="group" aria-label={ui("二维参数拖动区域")} onPointerDown={e=>{if(busy||gesture.current||e.button!==0)return;const ps=chosen as Parameter[];const g={source,axes:ps,values:ps.map(p=>p.value),original:ps.map(p=>p.value),ready:Promise.resolve().then(start),queue:Promise.resolve(),done:false,cancelled:false};g.ready.catch(()=>{});gesture.current=g;e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);move(e)}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))move(e)}} onPointerUp={()=>void finish()} onPointerCancel={()=>void finish(true)} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();void finish(true);}}} tabIndex={0}>
 <span className="pad-x"/><span className="pad-y"/><i style={{left:`${((values?.[0]??chosen[0]!.value)/span(chosen[0]!)+1)*50}%`,top:`${(1-(values?.[1]??chosen[1]!.value)/span(chosen[1]!))*50}%`}}/></div>
 <div className="parameter-note">X：{(values?.[0]??chosen[0]!.value).toFixed(3)}（±{span(chosen[0]!)}） · Y：{(values?.[1]??chosen[1]!.value).toFixed(3)}（±{span(chosen[1]!)}）</div></>}
 </details>;
}
