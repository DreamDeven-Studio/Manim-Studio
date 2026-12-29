import {ui} from './i18n';

export function buildContextMenu(
  data:any,
  emit:(event:string,value:any)=>void,
  invoke:(op:string,...args:any[])=>Promise<any>,
  close:()=>void,
) {
  const menu=document.createElement('div');
  menu.setAttribute('role','menu');
  menu.className='native-preview-menu';
  menu.onkeydown=e=>{
    const buttons=Array.from(menu.querySelectorAll('button:not(:disabled)')) as HTMLButtonElement[];
    if(['ArrowUp','ArrowDown'].includes(e.key)&&buttons.length){
      e.preventDefault();
      const n=buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(n+(e.key==='ArrowDown'?1:buttons.length-1))%buttons.length].focus();
    }
  };
  function add(label:string,action:()=>void,disabled=false,checked=false){
    const el=document.createElement('button');el.type='button';el.setAttribute('role','menuitem');
    el.textContent=(checked?'✓  ':'')+label;el.disabled=disabled;
    el.onclick=()=>{close();action()};menu.appendChild(el);
  }
  if(data.candidates){
    const kinds:Record<string,string>={point:'点',connection:'线/图形',object:'对象'};
    for(const candidate of data.candidates.filter((v:any)=>v?.name)){
      add(ui(kinds[candidate.kind]||'对象')+' · '+(candidate.label||candidate.name),
        ()=>void invoke('focus-object',candidate.name,null,false,!!data.additive));
    }
    return menu;
  }
  const {name,kind}=data;
  const edit=(kind:string,details={})=>emit('geometry-edit',{kind,name,...details});
  if(!name)return menu;
  const visible=data.visible===false;
  add(ui(visible?'显示对象':'隐藏对象'),()=>edit('object-visibility',{visible}));
  add(ui('删除对象'),()=>edit('object-delete'));
  if(kind==='point'){
    const label=data.label||'A';
    add(ui(data.labelVisible?'隐藏标签':'显示标签')+' '+label,
      ()=>void invoke('set-point-label',{name,text:label,visible:!data.labelVisible}));
    add(ui('修改标签文字…'),()=>emit('point-label-prompt',{name,label,visible:true}));
    const bind=(edge:any,parent:string|null)=>edit('point-binding',{parent,edgeMember:edge.edgeMember||0,edgeIndex:edge.edgeIndex||0,edgeAlpha:edge.edgeAlpha||0});
    add(ui('解除吸附'),()=>bind(data,null),!data.parent);
    add(data.snap?.parent?ui('重新吸附到')+' '+data.snap.parent:ui('重新吸附到悬停边'),()=>bind(data.snap,data.snap.parent),!data.snap?.parent);
  }
  if(kind==='connection'){
    for(const [style,label] of Object.entries({line:'直线',dashed:'虚线',arrow:'箭头',smooth:'平滑线'})){
      add(ui(label),()=>edit('connection-style',{style}),false,style===data.style);
    }
  }
  return menu;
}
