import { ui } from "./i18n";
import {useEffect,useRef,useState} from 'react';
import './numeric-slider.css';

type Props={label:string;name?:string;value:number;min:number;max:number;step?:number;disabled?:boolean;onBegin?:()=>void;onChange:(value:number)=>void;onCommit?:()=>void;onCancel?:()=>void};

/** Shared value field: drag to adjust, click/Enter to type, Escape to undo. */
export default function NumericSlider({label,name=label,value,min,max,step=.01,disabled=false,onBegin,onChange,onCommit,onCancel}:Props){
 const [editing,setEditing]=useState(false),[text,setText]=useState('');
 const editingRef=useRef(false),original=useRef(value),current=useRef(value),keyboard=useRef(false);
 const drag=useRef<{x:number;value:number;width:number;moved:boolean}|null>(null);
 const cleanup=useRef<()=>void>(()=>{});
 useEffect(()=>()=>{cleanup.current();drag.current=null;},[]);
 current.current=value;
 const display=Number.isFinite(value)?Number(value.toFixed(6)).toString():String(value);
 const fill=Math.max(0,Math.min(100,(value-min)/(max-min)*100));
 const change=(next:number)=>{current.current=next;onChange(next);};
 function cancel(){if(onCancel)onCancel();else change(original.current);}
 function edit(alreadyBegun=false){if(disabled||editingRef.current)return;if(!alreadyBegun){original.current=current.current;onBegin?.();}editingRef.current=true;setText(String(current.current));setEditing(true);}
 function finishEdit(accept:boolean){if(!editingRef.current)return;editingRef.current=false;setEditing(false);if(accept&&text.trim()&&Number.isFinite(Number(text))){change(Number(text));onCommit?.();}else cancel();}
 function finishDrag(accept:boolean){const gesture=drag.current;if(!gesture)return;drag.current=null;cleanup.current();if(!accept){cancel();return;}if(gesture.moved)onCommit?.();else edit(true);}
 function movePointer(e:PointerEvent){const gesture=drag.current;if(!gesture)return;const delta=e.clientX-gesture.x;if(!gesture.moved&&Math.abs(delta)<3)return;gesture.moved=true;const next=gesture.value+delta/Math.max(1,gesture.width)*(max-min)*(e.shiftKey?.1:1);const unit=e.ctrlKey?Math.max(1,step):step;change(+Math.max(min,Math.min(max,Math.round(next/unit)*unit)).toFixed(6));}
 return <div className="numeric-slider-row" role="group" aria-label={label}>
  <span className="numeric-slider-label" title={name}>{label}</span>
  <div className={'numeric-slider-control'+(editing?' editing':'')}>
   {editing?<input className="numeric-slider-input" type="number" aria-label={name} step={step} value={text} autoFocus disabled={disabled} onFocus={e=>e.currentTarget.select()} onChange={e=>{setText(e.target.value);if(Number.isFinite(e.target.valueAsNumber))change(e.target.valueAsNumber);}} onBlur={()=>finishEdit(true)} onKeyDown={e=>{e.stopPropagation();if(e.key==='Enter'){e.preventDefault();finishEdit(true);}if(e.key==='Escape'){e.preventDefault();finishEdit(false);}}}/>:
    <button type="button" className="numeric-slider-value" role="slider" aria-label={`${name}${" " + ui("滑块")}`} aria-valuenow={value} aria-valuemin={Math.min(min,value)} aria-valuemax={Math.max(max,value)} aria-valuetext={display} disabled={disabled} title="左右拖动调节 · 单击输入 · Shift 精调" onClick={e=>{if(e.detail===0)edit();}}
     onPointerDown={e=>{if(e.button!==0||disabled)return;e.preventDefault();e.stopPropagation();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);original.current=value;drag.current={x:e.clientX,value,width:e.currentTarget.getBoundingClientRect().width,moved:false};onBegin?.();const id=e.pointerId;const move=(event:PointerEvent)=>{if(event.pointerId===id)movePointer(event);};const up=(event:PointerEvent)=>{if(event.pointerId===id)finishDrag(true);};const abort=(event:PointerEvent)=>{if(event.pointerId===id)finishDrag(false);};window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',abort);cleanup.current=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',abort);};}}
     onLostPointerCapture={()=>finishDrag(true)}
     onBlur={()=>{if(keyboard.current){keyboard.current=false;onCommit?.();}}}
     onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();edit();return;}if(e.key==='Escape'&&drag.current){e.preventDefault();e.stopPropagation();finishDrag(false);return;}if(!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();e.stopPropagation();if(!keyboard.current){original.current=current.current;onBegin?.();keyboard.current=true;}const delta=step*(e.shiftKey?.1:1);change(e.key==='Home'?min:e.key==='End'?max:Math.max(min,Math.min(max,current.current+(['ArrowRight','ArrowUp'].includes(e.key)?delta:-delta))));}}
     onKeyUp={e=>{if(keyboard.current&&['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.stopPropagation();keyboard.current=false;onCommit?.();}}}>
     <span className="numeric-slider-fill" aria-hidden="true" style={{width:fill+'%'}}/><span className="numeric-slider-text">{display}</span>
    </button>}
  </div>
 </div>;
}

