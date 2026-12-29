import { ui } from "./i18n";
import {useState} from "react";
import {Pause, Play, Plus} from "lucide-react";
import "./scene-starter.css";
import orbitSource from "../runtime/starters/orbit.py?raw";

const scenes = [
  {id:"fractal", name:"分形星云", detail:"调整放大倍数，沿着曼德勃罗集的边界进入螺旋深处。", seconds:3.8},
  {id:"camera", name:"积木运镜", detail:"拖动时间轴上的三个相机关键帧，改变绕行节奏。", seconds:2.2},
  {id:"slits", name:"双缝干涉", detail:"调整波长和缝距，观察右侧光屏上亮纹的间隔。", seconds:3.9},
  {id:"finale", name:"粒子星球", detail:"改变球面半径，看黄金角排列的粒子从圆盘卷成星球。", seconds:5},
  {id:"light", name:"流光 M", detail:"改变光带的波纹频率，让彩色粒子汇聚成 M。", seconds:3.3},
  {id:"sine", name:"圆与正弦", detail:"把圆周上动点的高度画成一条波。", seconds:9},
  {id:"orbit", name:"李萨如曲线", detail:"换一组频率比，看看轨迹如何闭合。", seconds:8},
  {id:"knot", name:"三维三叶结", detail:"转动镜头，看空间曲线如何穿插。", seconds:8},
  {id:"area", name:"半径与面积", detail:"用 Manim CE 比较两个圆。半径加倍后，看看大圆的每一份和小圆有什么关系。", seconds:5}
];
const ratios = [["orbit11","1 ∶ 1"],["orbit","3 ∶ 2"],["orbit54","5 ∶ 4"]];
export const starterKeys = [...scenes.map(s=>s.id), "orbit11", "orbit54"];
// Only show a different preset if the *whole* scene matches that preset.
// A sample is always labelled and opened separately from the live canvas.
export function sampleForSource(id: string, source:string) {
  if (!id.startsWith("orbit") || source.length > 8000) return id;
  const clean = (s:string)=>s.replace(/\r\n/g,"\n").replace(/(ValueTracker\(\d+)\.0+\)/g,"$1)");
  const value=clean(source);
  for(const [key,ratio] of ratios){
    const [a,b]=ratio.split(" ∶ ");
    if (value === clean(orbitSource).replace("horizontal = ValueTracker(3)", "horizontal = ValueTracker("+a+")")
        .replace("vertical = ValueTracker(2)", "vertical = ValueTracker("+b+")")) return key;
  }
  return id;
}
export function starterTitle(id: string) {
  if (id.startsWith("orbit")) return ui("李萨如曲线")+" · "+ratios.find(([key])=>key===id)?.[1];
  return ui(scenes.find(s=>s.id===id)?.name || "");
}
export function SceneStarter({value, disabled, change}: {value:string; disabled:boolean; change:(id:string)=>void}) {
  const [paused,setPaused] = useState(()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [failed,setFailed] = useState("");
  const scene = scenes.find(s=>value.startsWith(s.id));
  return <div className="starter-picker">
    <div className="starter-options" role="group" aria-label={ui("起始场景")}>
      <button type="button" disabled={disabled} aria-pressed={!scene} onClick={()=>change("blank")}><Plus size={14}/>{ui("空白项目")}</button>
      {scenes.map(s=><button type="button" key={s.id} data-starter={s.id} title={s.id==="area"? "Manim CE": "ManimGL"} disabled={disabled} aria-pressed={scene===s} onClick={()=>change(s.id)}><img src={"./starters/"+s.id+".png"} alt=""/>{ui(s.name)}{s.id==="area"?" · CE":""}</button>)}
    </div>
    {!scene ? <div className="starter-gallery">{scenes.slice(0,4).map(s=>
      <button type="button" key={s.id} disabled={disabled} aria-label={ui("使用")+" "+ui(s.name)} onClick={()=>change(s.id)}>
        <img src={"./starters/"+s.id+".png"} alt=""/><span>{ui(s.name)}</span>
      </button>)}</div> :
      <div className="starter-detail">
        <div className="starter-screen">
          <video key={value} muted playsInline loop autoPlay={!paused} preload="auto" poster={"./starters/"+value+".png"} src={"./starters/"+value+".mp4"} onError={()=>setFailed(value)} />
          <button type="button" aria-label={paused?ui("播放样片"):ui("暂停样片")} disabled={failed===value} onClick={e=>{
            const clip = e.currentTarget.previousElementSibling as HTMLVideoElement;
            if (clip.paused) {void clip.play().then(()=>setPaused(false)).catch(()=>setFailed(value));}
            else {clip.pause(); setPaused(true);}
          }}>{paused?<Play size={13}/>:<Pause size={13}/>}</button>
        </div>
        <div className="starter-copy">
          <strong>{ui(scene.name)}</strong>
          <small>{failed===value?ui("样片未能播放"):scene.seconds+" " + ui(scene.id === "area" ? "秒 · Manim CE" : "秒 · ManimGL")}　{ui("可编辑源码")}</small>
          <p>{ui(scene.detail)}</p>
          {scene.id==="orbit" && <div role="group" aria-label={ui("横向与纵向频率比")} className="starter-ratios">{ratios.map(([key,text])=>
            <button type="button" key={key} disabled={disabled} data-ratio={key} aria-pressed={key===value} onClick={()=>change(key)}>{text}</button>)}</div>}
        </div>
      </div>}
  </div>;
}
