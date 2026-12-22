'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {windowChromeOptions} = require('./window-controls.cjs');
const policy = require('./tokens.json').window;
const finite = value => typeof value === 'number' && Number.isFinite(value);
function validBounds(rect) {
  return rect && ['x','y','width','height'].every(k => finite(rect[k])) && rect.width > 0 && rect.height > 0;
}
function normalBounds(state) {
  const rect = state?.normalBounds || state?.bounds;
  return validBounds(rect) ? rect : null;
}
function resolveWindowBounds(workArea, savedState) {
  if (!validBounds(workArea)) throw new TypeError('A logical-pixel workArea is required');
  const saved = normalBounds(savedState);
  const margin = Math.min(policy.safeMargin, Math.floor(Math.min(workArea.width, workArea.height) / 8));
  const maxWidth = Math.max(1, Math.floor(workArea.width - margin * 2));
  const maxHeight = Math.max(1, Math.floor(workArea.height - margin * 2));
  // An existing smaller window is user state, not a reason to discard it.
  const minWidth = Math.min(policy.minimum.width, maxWidth, saved?.width || Infinity);
  const minHeight = Math.min(policy.minimum.height, maxHeight, saved?.height || Infinity);
  const width = Math.round(Math.min(maxWidth, Math.max(minWidth, saved?.width || policy.initial.width)));
  const height = Math.round(Math.min(maxHeight, Math.max(minHeight, saved?.height || policy.initial.height)));
  const left = workArea.x + margin, top = workArea.y + margin;
  const x = saved ? Math.min(left + maxWidth - width, Math.max(left, saved.x)) : left + (maxWidth - width) / 2;
  const y = saved ? Math.min(top + maxHeight - height, Math.max(top, saved.y)) : top + (maxHeight - height) / 2;
  return {x:Math.round(x), y:Math.round(y), width, height, minWidth:Math.floor(minWidth), minHeight:Math.floor(minHeight)};
}
function createWindowOptions(screen, savedState) {
  const saved = normalBounds(savedState);
  const display = saved ? screen.getDisplayMatching(saved) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  return {...windowChromeOptions(), ...(process.platform === 'win32' ? {thickFrame:policy.nativeFrame.thickFrame} : {}),
    ...resolveWindowBounds(display.workArea, savedState)};
}
function readWindowState(file) {
  try {const state = JSON.parse(fs.readFileSync(file, 'utf8')); return normalBounds(state) ? state : null;} catch {return null;}
}
function restoreWindowState(win, savedState) {if (savedState?.maximized === true) win.maximize();}
function rememberWindowState(win, file) {
  let armed = false, changed = false, timer;
  const write = () => {
    if (!armed || !changed || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    const bounds = win.getNormalBounds();
    if (!validBounds(bounds)) return;
    const state = {schemaVersion:1, normalBounds:bounds, maximized:win.isMaximized()};
    try {fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file+'.tmp',JSON.stringify(state)); fs.renameSync(file+'.tmp',file);} catch {}
  };
  const schedule = () => {if (!armed) return; changed=true; clearTimeout(timer); timer=setTimeout(write,250);};
  // Host restores remembered maximization before arming. Initial layout isn't a user change.
  const arm = () => {setImmediate(() => {armed=true;});};
  win.once('ready-to-show',arm);
  for (const event of ['move','resize','maximize','unmaximize']) win.on(event,schedule);
  const close = () => {clearTimeout(timer); write();};
  win.on('close',close);
  return () => {clearTimeout(timer);win.removeListener('ready-to-show',arm);win.removeListener('close',close);for(const event of ['move','resize','maximize','unmaximize'])win.removeListener(event,schedule);};
}
function applyNativeFrame(win, runPython) {
  if (process.platform !== 'win32') return Promise.resolve({supported:false});
  const handle=win.getNativeWindowHandle();
  const hwnd=(handle.length===8?handle.readBigUInt64LE():BigInt(handle.readUInt32LE())).toString();
  const source=fs.readFileSync(path.join(__dirname,'native_frame.py'),'utf8');
  return runPython(source,[hwnd,String(policy.nativeFrame.cornerPreference)]);
}
module.exports={resolveWindowBounds,createWindowOptions,readWindowState,restoreWindowState,rememberWindowState,applyNativeFrame};
