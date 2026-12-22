import {useEffect,useState,type ReactNode} from 'react';

/** Check the real planner before offering an edit, rather than fail on first drag. */
export default function PositionGuard({source,scene,target,x,y,children}:{source:string;scene:string;target:string;x:number;y:number;children:ReactNode}){
 const [state,setState]=useState<{key:string;message:string}|null>(null);
 const key=scene+'\0'+target+'\0'+source;
 useEffect(()=>{
  let active=true;
  const timer=setTimeout(()=>{void window.studio.planObjectPosition({source,scene,target,x,y}).then(result=>{
   if(active)setState({key,message:result.ok?'':(result.message||'无法安全修改位置').replace(/^坐标修改未保存：/,'')});
  }).catch(error=>{if(active)setState({key,message:String(error)});});},120);
  return()=>{active=false;clearTimeout(timer)};
 },[key]);
 if(state?.key!==key)return <div className="position-check" aria-busy="true"/>;
 if(state.message)return <p className="parameter-note position-unavailable">{state.message}</p>;
 return <>{children}</>;
}
