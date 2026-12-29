import { ui } from "./i18n";
import {useEffect,useRef,useState} from 'react';
import NumericSlider from './NumericSlider';
import ParameterPad from './ParameterPad';
export {default as PositionGuard} from './PositionGuard';
import {ChevronDown} from 'lucide-react';

type Parameter={name:string;value:number;owner?:string;label?:string;description?:string};
export default function LiveParameters({source,scene,start,commit,error,owner=null,objects=[],offline=false}:{offline?:boolean;source:string;scene:string;start:()=>Promise<void>;commit:(before:string,after:string)=>Promise<void>;error:(message:string)=>void;owner?:string|null;objects?:{name:string;label:string}[]}){
 const [parameters,setParameters]=useState<Parameter[]>([]);
 const [annotating,setAnnotating]=useState(false),[target,setTarget]=useState(''),[note,setNote]=useState({owner:'@scene',label:'',description:''}),[saving,setSaving]=useState(false);
 const [draft,setDraft]=useState<{name:string;value:number}|null>(null);
 const sourceRef=useRef(source);sourceRef.current=source;
 const gesture=useRef<{name:string;source:string;original:number;value:number;offline:boolean;ready:Promise<void>;chain:Promise<void>;finishing?:boolean}|null>(null);
 useEffect(()=>{let valid=true;const timer=setTimeout(()=>{void window.studio.workbenchPlan({action:'parameters',source,scene}).then(r=>{if(valid){if(!r.ok)error(r.message);setParameters(r.parameters||[])}}).catch(e=>{if(valid)error(String(e))});},200);return()=>{valid=false;clearTimeout(timer)};},[source,scene]);
 useEffect(()=>{setAnnotating(false);},[owner,scene]);
 function choose(name:string){const p=parameters.find(p=>p.name===name);setTarget(name);setNote({owner:p?.owner||owner||'@scene',label:p?.label||'',description:p?.description||''});}
 async function saveNote(){setSaving(true);const before=sourceRef.current;try{const r=await window.studio.workbenchPlan({action:'parameter-annotation',source:before,scene,target,...note});if(!r.ok||!r.source)throw Error(r.message);await commit(before,r.source);setAnnotating(false);}catch(e){error(e instanceof Error?e.message:String(e));}finally{setSaving(false);}}
 function begin(name:string,value:number){
  if(gesture.current)return;
  const edit={name,source:sourceRef.current,original:value,value,offline,ready:Promise.resolve(),chain:Promise.resolve()};
  gesture.current=edit;edit.ready=offline?Promise.resolve():start();edit.ready.catch(()=>{});
 }
 function change(name:string,value:number,original:number){
  if(!Number.isFinite(value))return;begin(name,original);const edit=gesture.current;if(!edit||edit.finishing)return;
  edit.value=value;setDraft({name,value});
  if(edit.offline)return;
  edit.chain=edit.chain.then(async()=>{await edit.ready;if(value!==edit.value||sourceRef.current!==edit.source)return;const r=await window.studio.workbenchExecute({action:'parameter',target:name,value});if(!r.ok)throw Error(r.message);}).catch(e=>{error(e.message)});
 }
 async function finish(cancel=false){
  const edit=gesture.current;if(!edit||edit.finishing)return;edit.finishing=true;
  try{
   await edit.ready;await edit.chain;
   if(cancel){if(!edit.offline)await window.studio.workbenchExecute({action:'parameter',target:edit.name,value:edit.original});return;}
   if(sourceRef.current!==edit.source)throw Error('代码已变化，参数修改未保存');
   if(!edit.offline){const r=await window.studio.workbenchExecute({action:'parameter',target:edit.name,value:edit.value});if(!r.ok)throw Error(r.message);}
   if(edit.original===edit.value)return;
   const plan=await window.studio.workbenchPlan({action:'parameter',source:edit.source,scene,target:edit.name,value:edit.value});
   if(!plan.ok||!plan.source)throw Error(plan.message);await commit(edit.source,plan.source);
  }catch(e){if(!edit.offline)await window.studio.workbenchExecute({action:'parameter',target:edit.name,value:edit.original}).catch(()=>{});error(e instanceof Error?e.message:String(e));}
  finally{gesture.current=null;setDraft(null)}
 }
 if(!parameters.length)return null;
 const visible=parameters.filter(p=>p.owner===(owner||'@scene'));
 const unassigned=parameters.filter(p=>!p.owner||(!['@scene','@internal',...objects.map(o=>o.name)].includes(p.owner))).length;
 return <details className="parameter-disclosure" key={owner||'@scene'} open><summary className="explorer-caption"><ChevronDown size={14}/><strong>{owner?(objects.find(o=>o.name===owner)?.label||owner)+" " + ui("· 参数"):ui("场景设置")}</strong><span className="object-count" title={ui("可编辑参数数量")}>{visible.length}</span></summary>
 <div className="live-parameters">{offline && visible.length>0 && <small className="parameter-note">{ui("参数会写入源码，恢复渲染后可查看效果。")}</small>}{visible.map(p=>{const value=draft?.name===p.name?draft.value:p.value;const span=Math.max(10,Math.abs(p.value)*2);return <div key={p.name} title={p.description}><NumericSlider name={p.name} label={p.label||p.name} value={value} min={-span} max={span} onBegin={()=>begin(p.name,p.value)} onChange={next=>change(p.name,next,p.value)} onCommit={()=>void finish()} onCancel={()=>void finish(true)}/>{p.description&&<small className="parameter-note">{p.description}</small>}</div>})}
 {!offline&&visible.length>=2&&<ParameterPad key={owner||'@scene'} parameters={visible} source={source} scene={scene} start={start} commit={commit} error={error}/>}
 {!visible.length&&<small className="parameter-note">{owner?ui("此对象还没有标注参数"):ui("没有场景级参数；选择对象查看它的参数。")}</small>}
 <button className="cancel-button parameter-annotate" onClick={()=>{choose(visible[0]?.name||parameters.find(p=>!p.owner)?.name||parameters[0].name);setAnnotating(!annotating);}}>{ui("参数批注")}{unassigned?` · ${unassigned}${" " + ui("项待标注")}`:''}</button>
 {annotating&&<div className="parameter-annotation-editor">
 <label>{ui("参数")}<select aria-label={ui("批注参数")} value={target} onChange={e=>choose(e.target.value)}>{parameters.map(p=><option key={p.name} value={p.name}>{p.label?`${p.label} (${p.name})`:p.name}</option>)}</select></label>
 <label>{ui("归属")}<select aria-label={ui("参数归属")} value={note.owner} onChange={e=>setNote({...note,owner:e.target.value})}><option value="@scene">{ui("场景设置")}</option><option value="@internal">{ui("内部控制（隐藏）")}</option>{objects.map(o=><option key={o.name} value={o.name}>{o.label}</option>)}</select></label>
 <label>{ui("名称")}<input aria-label={ui("参数名称")} value={note.label} maxLength={40} onChange={e=>setNote({...note,label:e.target.value})}/></label>
 <label>{ui("说明")}<input aria-label={ui("参数说明")} value={note.description} maxLength={300} onChange={e=>setNote({...note,description:e.target.value})}/></label>
 <div><button className="cancel-button" disabled={saving} onClick={()=>setAnnotating(false)}>{ui("取消")}</button><button className="save-button" disabled={saving||!note.label.trim()||!note.description.trim()} onClick={()=>void saveNote()}>{ui("保存批注")}</button></div>
 </div>}
 </div></details>;
}
