(async()=>{
 if(window.__qaStarted)return;window.__qaStarted=true;
 const call=(op,...args)=>window.__TAURI__.core.invoke('dispatch',{op,args});
 const report=x=>call('qa-report',x);
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
 const rect=node=>{const b=node.getBoundingClientRect();return [b.left,b.top,b.width,b.height].map(Math.round)};
 const check=(b,msg)=>{if(!b)throw Error(msg)};
 const wait=async (fn,ms=18000)=>{const t=performance.now();while(!fn()){if(performance.now()-t>ms)throw Error('timeout '+fn);await sleep(120)}};
 const errors=[];
 window.addEventListener('error',e=>errors.push(e.message));
 window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
 const original=console.error;console.error=(...a)=>{errors.push(a.map(String).join(' ').slice(0,300));original(...a)};
 try {
   await wait(()=>all('.project-card').length===8);
   const host=window.studio;
   if(window.studioPlatform==='win32'){
     await window.studioLanguage.select('zh-Hans');
     window.dispatchEvent(new Event('focus'));
     await wait(()=>document.documentElement.lang==='zh-Hans');
     for(const width of [1320,740,600]){
       await call('qa-resize',width);
       await wait(()=>Math.abs(innerWidth-width)<3);
       await sleep(350);
       const bar=rect($('.titlebar')),create=rect($('.project-hero-actions .primary-action'));
       check(bar[3]===44 && rect($('.project-home'))[1]===44,'unified title');
       check(create[2]===108 && create[3]===32,'create project size');
       check(getComputedStyle($('.project-card')).borderRadius==='2px','card radius');
       check(all('.win-controls button').length===3,'caption controls');
       check(!$('.light-indicator'),'render badge');
     }
     await report({done:true,ok:!errors.length,errors});
     return;
   }
   host.onProxyStatus(state=>{void report({proxy:state.status,info:state.message})});
   for(const type of ['loadedmetadata','canplay','error','stalled']){
     document.addEventListener(type,e=>{
       const v=e.target;
       if(v?.classList?.contains('ce-preview-video'))void report({media:type,network:v.networkState,ready:v.readyState,error:v.error?.code});
     },true);
   }
   host.onLog(message=>{
     if(/(增量|内存达到|磁盘空间不足|渲染失败|该任务仍在|资源不足|已停止占用|内存增长|低于渲染|内存上限)/.test(message))void report({log:String(message).slice(-160)});
   });
   const inspect=(arrow=null)=>window.__TAURI__.core.invoke('inspect_window',{arrow});
   const header=async (scale,tag)=>{
     const native=await inspect();
     const title=$('.titlebar'), brand=$('.brand-mark'), right=$('.titlebar-actions');
     const lights=native.lights, center=lights[0][1]+lights[0][3]/2;
     const top=title.getBoundingClientRect(),icon=brand.getBoundingClientRect();
     const row=$('.dock-workspace')||$('.project-home');
     const divider=getComputedStyle(title).boxShadow;
     check(divider.includes('inset') && divider.includes('0px -1px') && !$('.light-indicator'),'titlebar '+divider);
     await report({titleCheck:tag,divider,scale,lights,bar:rect(title),logo:rect(brand),tools:rect(right),
       next:rect(row),overlay:native.overlay,size:native.size});
     check(native.overlay&&native.resizable&&!native.visible,'native overlay or activation');
     check(title.dataset.tauriDragRegion==='deep','missing drag area');
     check(icon.left*scale>lights[2][0]+lights[2][2]+3,'brand overlaps traffic lights');
     check(Math.abs((icon.y+icon.height/2)*scale-center)<=3,'controls off center '+center);
     check(Math.abs(top.height*scale-44)<=2 && Math.abs(top.bottom-row.getBoundingClientRect().top)<2,'header overlaps workspace');
     check(right.getBoundingClientRect().right<=innerWidth+1,'titlebar clipped');
     check(native.items.some(item=>item[1]==='performMiniaturize:')&&native.items.some(item=>item[1]==='performZoom:'),'native window menu');
   };
   const halfWindow=async key=>{
     const state=await inspect(key);
     const [x,y,w,h]=state.work;
     const [a,b]=[Math.floor(w/2),Math.floor(h/2)];
     const target=({123:[x,y,a,h],124:[x+a,y,w-a,h],125:[x,y,w,b],126:[x,y+b,w,h-b]})[key];
     const got=[...state.origin,...state.size];
     await report({tile:key,got,target});
     check(got.every((n,i)=>Math.abs(n-target[i])<2),'native half size '+key);
     await wait(()=>Math.abs(innerWidth-got[2])<2 && Math.abs(innerHeight-got[3])<2);
     await sleep(240);
   };
   await report({windowMenu:(await inspect()).items});
   await header(1,'home');
   for(const key of [123,124,125,126]){
     await halfWindow(key);
     await header(1,'tiled home');
   }
   await call('qa-resize',1320);await sleep(300);
   const photos=all('.project-thumb > img');
   await report({lang:document.documentElement.lang,imgs:photos.map(el=>el.naturalWidth),w:innerWidth});
   check(photos.length===8&&photos.every(i=>i.naturalWidth>0),'thumbnail');
   const setValue=(input,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))};
   const layout=nodes=>nodes.map(rect);
   const compare=(a,b,topic)=>check(JSON.stringify(a)===JSON.stringify(b),topic+" "+JSON.stringify([a,b]));
   const empty=()=>layout(all('.empty-projects img,.empty-projects svg,.empty-projects strong,.empty-projects span'));
   const state=()=>all('.project-hero-actions button,.project-tabs button,.project-result-count,.project-sort,.project-filters .search-box').map(rect);
   for(const lang of ['zh-Hans','en','ja','ko','zh-Hant','zh-Hans']){
    await window.studioLanguage.select(lang);
    window.dispatchEvent(new Event('focus'));
    await wait(()=>document.documentElement.lang===lang);
    for(const w of [1320,740]){
     await call('qa-resize',w);await wait(()=>Math.abs(innerWidth-w)<3);await sleep(190);
     const base=state();
     const create=$('.project-hero-actions .primary-action');
     const radius=getComputedStyle($('.project-card')).borderRadius;
     check(radius==='2px' && create.offsetHeight===32 && create.scrollWidth<=create.clientWidth+1,'compact library '+lang);
     await report({lang,w,create:rect(create),radius});
     check(base.length===8,'missing toolbar');
     let blank;
     for(const i of [1,2,0]){
       all('.project-tabs button')[i].click();await sleep(100);
       compare(state(),base,'tab shift '+lang+' '+w);
       if(i===1){blank=empty();check(blank.length===3,'empty slots')}
       if(i===2)compare(empty(),blank,'empty archive/trash shift '+lang+' '+w);
     }
     const search=$('.project-filters input');
     setValue(search,'No search results 000');await sleep(115);check(!!$('.empty-projects'),'empty');
     compare(state(),base,'search controls '+lang+' '+w);compare(empty(),blank,'search empty '+lang+' '+w);
     setValue(search,'');await sleep(115);
     if(lang==='zh-Hans'){
       const reload=detail=>window.dispatchEvent(new CustomEvent('studio-imported',{detail}));
       const native=host.listProjects,read=await native();let answer;
       const pending=new Promise(resolve=>{answer=resolve});
       host.listProjects=()=>pending;reload();await sleep(120);compare(state(),base,'loading shift');
       host.listProjects=()=>Promise.reject(new Error('QA temporary error'));reload();await wait(()=>$('.project-result-count button'));
       answer(read);await sleep(130);check(!!$('.project-result-count button'),'obsolete load overwrote failure');compare(state(),base,'failure shift');
       host.listProjects=native;$('.project-result-count button').click();await wait(()=>!$('.project-result-count button'));compare(state(),base,'retry shift');
       // Keep the periodic refresh in sync with the simulated count.
       const counted={...read,trash:Array.from({length:1234},(_,i)=>({name:'test',id:String(i)}))};
       host.listProjects=async()=>counted;
       try {
         reload(counted);await wait(()=>$('.project-trash-count'));
         compare(state(),base,'count shift');
       } finally {host.listProjects=native;}
       reload(read);await wait(()=>!$('.project-trash-count'));compare(state(),base,'empty count');
     }
     check(document.documentElement.scrollWidth<=innerWidth+1,'homepage overflow');
     await report({lang,w,toolbar:base,empty:blank});
    }
   }
   await call('qa-resize',1320);await sleep(220);
   const card=all('.project-card').find(e=>e.textContent.includes('积木运镜'));card.click();
   await wait(()=>$('.viewport'));
   await report({drawing:rect($('.viewport')),body:document.body.innerText.slice(0,130)});
   check(!$('.light-start,.light-indicator,.storage-rest'),'automatic preview blocked');
   await wait(()=>$('.mac-live-preview[data-frame-sequence]'),105000);
   const canvas=$('.mac-live-preview');const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
   check(pixels.some((v,i)=>i%4===0&&v>90),'blank live preview');
   await wait(()=>!$('.mac-live-surface').hidden);
   for(const key of [123,126]){
     await halfWindow(key);
     await header(1,'tiled editor');
     const frame=rect($('.viewport'));
     check(frame[2]>60&&frame[3]>34,'preview at half size');
   }
   await call('qa-resize',1320);await sleep(380);
   const q=$('.preview-quality');const before=rect(q);q.click();await sleep(120);
   check(all('[role="option"]').length>=4,'quality choices');document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));check(JSON.stringify(rect(q))===JSON.stringify(before),'quality moved');
   await report({frame:canvas.dataset.frameSequence,pixels:[canvas.width,canvas.height],gizmo:rect($('.gizmo-center')),quality:before});
   for(const w of [1320,740]){
     await call('qa-resize',w);await sleep(440);
     const g=$('.gizmo-center'),b=g.getBoundingClientRect();
     check(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===g,'gizmo blocked '+w);
     await report({w,editor:rect($('.viewport')),gizmo:rect(g),overflow:document.documentElement.scrollWidth-innerWidth});
   }
   await wait(()=>$(".monaco-editor"),5000);const monaco=rect($(".monaco-editor")); await report({monaco,root:rect($('.editor-wrap')),codeLines:all('.view-line').length});check(monaco[2]>80&&monaco[3]>75,"monaco size");const pose=await host.captureCamera();check(pose.ok,'capture');
   const center=()=>{
     const button=$('.gizmo-center'),b=button.getBoundingClientRect(),box=$('.mac-camera-gizmo').getBoundingClientRect();
     const cx=b.x+b.width/2,cy=b.y+b.height/2;
     check(Math.abs(cx-box.x-box.width/2)<1.6&&Math.abs(cy-box.y-box.height/2)<1.6,'gizmo center alignment');
     check(document.elementFromPoint(cx,cy)===button,'gizmo occluded '+JSON.stringify([innerWidth,rect(button),rect($('.viewport'))]));
   };
   const fitted=()=>{
     const frame=$('.viewport').getBoundingClientRect(),slot=$('.viewport-slot').getBoundingClientRect();
     const expectedWidth=Math.min(slot.width-20, (slot.height-20)*16/9);
     check(Math.abs(frame.width-expectedWidth)<2 && Math.abs(frame.height-frame.width*9/16)<1.6 &&
           Math.abs(frame.left+frame.width/2-slot.left-slot.width/2)<1.6 &&
           Math.abs(frame.top+frame.height/2-slot.top-slot.height/2)<1.6,
           'canvas not fitted '+JSON.stringify([rect($('.viewport')),rect($('.viewport-slot')),expectedWidth]));
   };
   const saved=rect($('.viewport'));
   for(const zoom of [0.8,1.6,1]){
     await host.setUiZoom(zoom);await sleep(600);await header(zoom,'editor');
     for(const wide of [false,true,false,true,false]){
        if(wide!==!!$('.preview-focus-mode'))$('.focus-preview-button').click();
        await wait(()=>!!$('.preview-focus-mode')===wide);
        fitted();
        await sleep(440);await wait(()=>!$('.mac-camera-gizmo').hidden);center();fitted();
        const box=rect($('.viewport'));check(box[2]>60&&box[3]>34,'empty focus');
        await report({zoom,wide,viewport:box,innerWidth,center:rect($('.gizmo-center'))});
     }
   }
   const restored=rect($('.viewport'));check(restored.every((v,i)=>Math.abs(saved[i]-v)<3),'focus size not restored '+JSON.stringify([saved,restored]));
   await call('qa-resize',1320);await sleep(400);
   const views=[];
   const angles=[[-90,90],[90,90],[180,90],[0,90],[0,0],[0,180]];
   for(const key of ['x.positive','x.negative','y.positive','y.negative','z.positive','z.negative']){
     $('.gizmo-node.'+key).click();
     // Intentionally capture before the 200 ms transition has finished.
     await sleep(85);
     const result=await host.captureCamera();check(result.ok,'camera '+key);
     const [theta,phi]=result.pose.slice(9).split(',').slice(0,2).map(Number);
     const [a,b]=angles[views.length];
     check(Math.abs((theta-a+540)%360-180)<.001 && Math.abs(phi-b)<.001,'camera preset '+key+' '+result.pose);
     views.push(result.pose);center();
   }
   check(new Set(views).size===6,'camera directions '+JSON.stringify(views));
   await report({views});
   await host.openAddMenu({x:400,y:200,mode:'add',world:[0,0,0],fixed:[0,0,0],target:null});
   await wait(()=>$('iframe')?.contentDocument?.querySelector('#rows button'));
   await host.closeFloatingMenu();check(!$('iframe'),'add popup did not close');
   const stopped=await host.stopScene();check(stopped.ok,'stop');
   const poster=await host.getLastFrame();check(!!poster,'last frame missing');
   const stored=await fetch(poster);check(stored.ok&&(await stored.blob()).size>1200,'empty poster');
   await report({poster:true});

   // Operate only the disposable example. Confirm that recording a live camera
   // actually updates Python and that the editor's Undo restores the file.
   const originalCamera=await host.readScene();
   const waitSource=async fn=>{
     const started=performance.now();
     while(!fn(await host.readScene())){
       if(performance.now()-started>16000)throw Error('source timeout '+fn);
       await sleep(150);
     }
   };
   const started=await host.runScene({sceneName:'MainScene',quality:'low',startPaused:true});
   check(started.ok,'second live session');
   await wait(()=>!$('.mac-live-surface').hidden && $('.mac-live-preview')?.width===854,65000);
   const beforeDrag=await host.captureCamera();check(beforeDrag.ok,'before drag');
   const input=window.studioMacPreview.input;
   await input({type:'down',x:.48,y:.47,button:2,modifiers:0});
   await input({type:'move',x:.62,y:.53,button:2,modifiers:0});
   await input({type:'up',x:.62,y:.53,button:2,modifiers:0});
   await sleep(720);
   const turn=await host.captureCamera();
   check(turn.ok&&turn.pose!==beforeDrag.pose,'camera drag '+JSON.stringify([beforeDrag,turn]));
   $('.timeline-toolbar .record-camera').click();
   await waitSource(code=>code!==originalCamera && code.includes('pose='+turn.pose.replace(/\s+/g,' ')));
   await wait(()=>!$('.code-heading .dirty-dot'));
   $('.code-heading button[title="撤销"]').click();
   await waitSource(code=>code===originalCamera);
   await sleep(820);
   await host.stopScene();
   await report({cameraSaved:true,cameraUndo:true,rotation:[beforeDrag.pose,turn.pose]});
   const home=$('button[title="返回项目"]');check(!!home && !home.disabled,"return home");home.click();
   await wait(()=>all('.project-card').length===8);
   await sleep(220);
   $('.project-hero-actions .primary-action').click();
   await wait(()=>!!$('[data-starter="area"]'));
   const starter=$('[data-starter="area"]');
   const fields=()=>layout(all('.project-name-field input,.project-blank-form .dialog-actions button,.starter-error'));
   for(const w of [740,1320]){
     await call("qa-resize",w);await sleep(280);
     $('.starter-options button').click();await sleep(200);
     const form=fields();
     check(form.length===4,'create controls');
     for(const id of ["camera","orbit","area"]){
       const choice=$('[data-starter="'+id+'"]');choice.click();
       await sleep(320);
       compare(form,fields(),'starter layout '+id+' '+w);
       check(choice.getBoundingClientRect().bottom<=$('.starter-options').getBoundingClientRect().bottom+1,'starter list clipping');
       check($('.starter-screen video')?.error==null,'sample failed '+id+' '+w);
     }
     await report({w,starter:rect(starter),entry:form});
   }
   const create=$('.project-blank-form .save-button');
   check(!create.disabled && $('.project-name-field input').value.includes('半径与面积'),'starter selection');
   create.click();
   await wait(()=>$('.community-preview .ce-preview-prompt') && $('.ce-film-panel')?.getBoundingClientRect().height>40,45000);
   const panel=$('.ce-film-panel'), box=panel.querySelector('textarea');
   const buttons=()=>layout(all('.ce-film-panel .prompt-footer > *'));
   await wait(()=>!panel.querySelector('.prompt-footer button').disabled);
   await sleep(300);
   const press=panel.querySelectorAll('.prompt-footer button');
   const ce=await host.inspectCeFilm();
   if(ce.ok){
     await wait(()=>!press[2].disabled);
     for(const w of [1320,740]){
       await call("qa-resize",w);await sleep(260);
       const base=buttons();check(base.length===4,'CE controls');
       press[2].click();await wait(()=>!!$('.ce-status').textContent);
       compare(base,buttons(),'missing narration shrank buttons');
       Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,'半径加倍，圆的面积会变成原来的几倍？');
       box.dispatchEvent(new Event('input',{bubbles:true}));await sleep(100);
       press[0].click();await wait(()=>press[0].textContent.includes('已记住'));
       compare(base,buttons(),'save changed button size');
       check((await host.loadCeFilmSettings()).narration===box.value,'CE settings not persisted');
       await report({ceControls:buttons(),w,panel:rect(panel)});
       Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,'');
       box.dispatchEvent(new Event('input',{bubbles:true}));await sleep(100);
     }
     const play=$('.ce-preview-prompt button');const pos=rect(play);play.click();
     await wait(()=>play.textContent.includes('停止预览'));compare(pos,rect(play),'CE preview button moved');
     await report({communityStarted:true});
     await wait(()=>$('.ce-preview-video')?.readyState>=2 || (!play.textContent.includes('停止预览') && play.isConnected),120000);
     check($('.ce-preview-video')?.readyState>=2,'Community video did not start '+$('.ce-preview-prompt span')?.title);
     const movie=$('.ce-preview-video');
     check(movie.videoWidth===1280&&movie.videoHeight===720&&Math.abs(movie.duration-5)<.1,'CE preview video');
     await report({community:[movie.videoWidth,movie.videoHeight,movie.duration],muted:movie.muted});
     movie.pause();
   } else await report({community:false,missing:ce.ce.missing});
   await host.stopScene();
   await report({monacoAvailable:!!window.monaco,modelCount:window.monaco?.editor?.getModels().length});
   await wait(()=>!!window.monaco?.editor?.getModels().some(m=>m.getValue().includes("class MainScene")),8500);
   const model=window.monaco.editor.getModels().find(m=>m.getValue().includes("from manim import"));
   check(!!model,'CE editor source');
   const originalSource=model.getValue();
   const heading=()=>layout(all('.code-heading .heading-actions button'));
   const clean=heading();
   model.setValue(originalSource+"\n# 验收：保存中文批注\n");
   await wait(()=>!!$('.code-heading .dirty-dot'));
   compare(clean,heading(),'dirty editor controls');
   $('.code-heading button[title="保存"]').click();await wait(()=>!$('.code-heading .dirty-dot'));
   check((await host.readScene()).includes('保存中文批注'),'editor failed to save');
   compare(clean,heading(),'save changed editor controls');
   await wait(()=>!!$('.community-preview .ce-preview-prompt') && !$('.ce-preview-video'));
   check(!$('.timeline-toolbar .record-camera') && !$('.timeline-toolbar .apply-camera'),'CE camera editing still enabled');
   for(const label of ['导入 GeoGebra 文件（.ggb）','导入 Blender 动画']) {
     check($('.titlebar button[aria-label="'+label+'"]')?.disabled,label+' should require ManimGL');
   }
   const rowSelector='.timeline-base-track .track-label[data-object-name="disk"]';
   await wait(()=>!!$(rowSelector));
   $(rowSelector).click();
   await wait(()=>!!$('.timeline-base-track.selected .track-label[data-object-name="disk"]'));
   const beforeTime=await host.readScene();
   const handle=$(rowSelector).parentNode.querySelector('.clip-resize');
   check(!!handle,'CE resize handle');
   const drag=(node,type,x)=>node.dispatchEvent(new PointerEvent(type,
       {clientX:x,clientY:10,button:0,pointerId:49,pointerType:'mouse',bubbles:true,cancelable:true}));
   drag(handle,'pointerdown',102);drag(window,'pointermove',145);await sleep(150);drag(window,'pointerup',145);
   await waitSource(source=>source!==beforeTime);
   const timing=await host.readScene();
   check(!/manimlib|time_span|studio-default-exits/.test(timing),'ManimGL insertion in CE source');
   check(timing.replace(/run_time=[\d.]+/,'run_time=1')===beforeTime,'CE group timing changed other code');
   await wait(()=>!$('.code-heading .dirty-dot'));
   $('.code-heading button[title="撤销"]').click();
   await waitSource(source=>source===beforeTime);
   await wait(()=>!$('.code-heading .dirty-dot'));
   await report({editorSaved:true,staleMovieCleared:true,ceSelection:true,ceTimingUndo:true});
   if(ce.ok){
     // Exercise a real export using the timeline and the exact same controls as
     // a user. An odd width must block submission without moving the actions.
     $('.timeline-export').click();await wait(()=>$('.studio-export'));
     const dialog=$('.studio-export');
     const shape=()=>layout(all('.studio-export .export-choice-row button, .studio-export .dialog-actions button'));
     const submit=dialog.querySelector('.primary-action');
     const [width,height]=dialog.querySelectorAll('input[type="number"]');
     const format=dialog.querySelector('select');
     for(const w of [1320,740]){
       await call('qa-resize',w);await sleep(300);
       const positions=shape();check(positions.length===5,'export button group');
       setValue(width,'319');await wait(()=>submit.disabled);
       compare(shape(),positions,'odd export width');
       setValue(width,'320');setValue(height,'180');await wait(()=>!submit.disabled);
       compare(shape(),positions,'valid export width');
       for(const type of ['mov','webm','gif','png-sequence','mp4']){
          format.value=type;format.dispatchEvent(new Event('change',{bubbles:true}));await sleep(100);
          check(format.value===type,'export format '+type);
          compare(shape(),positions,'format position '+type+' '+w);
       }
     }
     dialog.querySelector('.export-choice-row button').click();
     await wait(()=>dialog.querySelector('.export-choice-row .active')?.textContent.includes('24'));
     submit.click();await wait(()=>$('.export-complete-toast'),125000);
     check($('.export-complete-toast.completed'),'export failed '+$('.export-complete-toast').innerText);
     const entry=(await host.listExports())[0];
     check(entry?.status==='completed'&&entry.file?.endsWith('.mp4')&&entry.width===320&&entry.height===180&&entry.fps===24,'export details '+JSON.stringify(entry));
     $('.export-complete-toast .icon-button').click();await wait(()=>!$('.export-complete-toast'));
     await report({exported:[entry.width,entry.height,entry.fps,entry.format],exportHistory:true});
   }
   await report({done:true,ok:!errors.length,errors,pose:pose.pose});
 } catch(error){
   const v=$('.ce-preview-video');
   await report({ok:false,done:true,error:String(error),errors,body:document.body.innerText.slice(-250),
    media:v?{ready:v.readyState,network:v.networkState,error:v.error?.code,paused:v.paused,box:rect(v)}:null});
 }
})();
