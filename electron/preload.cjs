const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld('studioPlatform', process.platform);
contextBridge.exposeInMainWorld('studioStore', process.argv.includes('--manim-studio-store'));
contextBridge.exposeInMainWorld('studioMacPreview', {
  subscribe: callback => {
    const listener = (_event, frame) => callback(frame);
    ipcRenderer.on('studio:mac-preview-frame', listener);
    return () => ipcRenderer.removeListener('studio:mac-preview-frame', listener);
  },
  acknowledge: (runId, sequence) => ipcRenderer.send('studio:mac-preview-ack', runId, sequence),
  input: value => ipcRenderer.send('studio:mac-preview-input', value),
});
contextBridge.exposeInMainWorld('studioDocument', {
  update: state => ipcRenderer.send('studio:document-state', state),
  onCloseSave: callback => {
    const listener = async (_event, id) => {
      let ok = false;
      try { ok = (await callback()).ok === true; } catch (error) { console.error('Close save failed', error); }
      ipcRenderer.send('studio:close-saved', id, { ok });
    };
    ipcRenderer.on('studio:close-save', listener);
    return () => ipcRenderer.removeListener('studio:close-save', listener);
  },
});
contextBridge.exposeInMainWorld('studioMenu', {
  update: state => ipcRenderer.send('studio:menu-state', state),
  subscribe: callback => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('studio:menu-command', listener);
    return () => ipcRenderer.removeListener('studio:menu-command', listener);
  },
});
contextBridge.exposeInMainWorld('studioLocalMode', process.argv.includes('--manim-studio-local-mode'));
contextBridge.exposeInMainWorld('astereveAccount', {
  action: (action, data) => ipcRenderer.invoke('account:action', action, data),
  subscribe: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('account:changed', listener);
    return () => ipcRenderer.removeListener('account:changed', listener);
  },
});

contextBridge.exposeInMainWorld('astereveWindow', {request: command=>ipcRenderer.invoke('window:command',command),subscribe: callback=>{const listener=(_event,state)=>callback(state);ipcRenderer.on('window:state',listener);return()=>ipcRenderer.removeListener('window:state',listener)}});
contextBridge.exposeInMainWorld("studio", {
  planObjectDeletion: (source,target,scene)=>ipcRenderer.invoke("studio:plan-object-deletion",source,target,scene),
  showQualityMenu: (bounds,current) => ipcRenderer.invoke("studio:quality-menu",bounds,current),
  showTooltip: tip => ipcRenderer.send("studio:tooltip", tip),
  inspectRuntime: () => ipcRenderer.invoke('studio:runtime-inspect'),
  installRuntime: id => ipcRenderer.invoke('studio:runtime-install', id),
  cancelRuntime: () => ipcRenderer.invoke('studio:runtime-cancel'),
  onRuntimeStatus: callback => { const listener = (_event, status) => callback(status); ipcRenderer.on('studio:runtime-status', listener); return () => ipcRenderer.removeListener('studio:runtime-status', listener); },
  onRuntimeSetupRequested: callback => { const listener = () => callback(); ipcRenderer.on('studio:runtime-open', listener); return () => ipcRenderer.removeListener('studio:runtime-open', listener); },
  listFonts: () => ipcRenderer.invoke("studio:list-fonts"),
  fontCss: id => ipcRenderer.invoke("studio:font-css",id),
  importFont: () => ipcRenderer.invoke("studio:import-font"),
  setPreviewQuality: quality => ipcRenderer.invoke("studio:preview-quality",quality),
  getConfig: () => ipcRenderer.invoke("studio:get-config"),
  startupHealth: ok => ipcRenderer.invoke('studio:startup-health', ok),
  getAppVersion: () => ipcRenderer.invoke("studio:get-app-version"),
  getUpdateStatus: () => ipcRenderer.invoke('studio:get-update-status'),
  downloadUpdate: () => ipcRenderer.invoke('studio:download-update'),
  updatePrepared: (id, state) => ipcRenderer.send('studio:update-prepared', id, state),
  onUpdatePrepare: callback => { const listener = (_event, id) => callback(id); ipcRenderer.on('studio:update-prepare', listener); return () => ipcRenderer.removeListener('studio:update-prepare', listener); },
  onUpdateRelease: callback => { const listener = () => callback(); ipcRenderer.on('studio:update-release', listener); return () => ipcRenderer.removeListener('studio:update-release', listener); },
  checkForUpdates: () => ipcRenderer.invoke("studio:check-for-updates"),
  installUpdate: () => ipcRenderer.invoke("studio:install-update"),
  createProjectFolder: (name) => ipcRenderer.invoke("studio:create-project-folder", name),
  updateProjectFolder: (name, changes) => ipcRenderer.invoke("studio:update-project-folder", name, changes),
  renameProjectFolder: (name, target) => ipcRenderer.invoke("studio:rename-project-folder", name, target),
  setProjectFolder: (name, folder) => ipcRenderer.invoke("studio:set-project-folder", name, folder),
  listProjects: () => ipcRenderer.invoke("studio:list-projects"),
  createProject: (name, starter) => ipcRenderer.invoke("studio:create-project", name, starter),
  browse3b1b: (url) => ipcRenderer.invoke("studio:browse-3b1b", url),
  list3b1bYear: (year) => ipcRenderer.invoke("studio:list-3b1b-year", year),
  list3b1bFiles: (year, project) => ipcRenderer.invoke("studio:list-3b1b-files", year, project),
  inspect3b1bProject: (year, project, entry) => ipcRenderer.invoke("studio:inspect-3b1b-project", year, project, entry),
  import3b1b: (request) => ipcRenderer.invoke("studio:import-3b1b", request),
  resolve3b1bDependencies: (name, placeholders = false) => ipcRenderer.invoke("studio:resolve-3b1b-dependencies", name, placeholders),
  duplicateProject: (name) => ipcRenderer.invoke("studio:duplicate-project", name),
  renameProject: (name, nextName) => ipcRenderer.invoke("studio:rename-project", name, nextName),
  archiveProject: (name, archived) => ipcRenderer.invoke("studio:archive-project", name, archived),
  pinProject: (name, pinned) => ipcRenderer.invoke("studio:pin-project", name, pinned),
  trashProjectFolder: (name) => ipcRenderer.invoke("studio:trash-project-folder", name),
  trashProject: (name) => ipcRenderer.invoke("studio:trash-project", name),
  restoreProject: (id) => ipcRenderer.invoke("studio:restore-project", id),
  selectProject: (name) => ipcRenderer.invoke("studio:select-project", name),
  getLastFrame: () => ipcRenderer.invoke("studio:get-last-frame"),
  onReplayRequest: callback => {const fn=()=>callback();ipcRenderer.on('studio:replay-request',fn);return()=>ipcRenderer.removeListener('studio:replay-request',fn)},
  getProxy: (sceneName,quality) => ipcRenderer.invoke("studio:get-proxy", sceneName,quality),
  generateProxy: (sceneName,quality,options) => ipcRenderer.invoke("studio:generate-proxy", sceneName,quality,options),
  seekExactFrame: (sceneName, time, source, mode = "exact") => ipcRenderer.invoke("studio:seek-exact-frame", sceneName, time, source, mode),
  listAnimationCatalog: () => ipcRenderer.invoke("studio:list-animation-catalog"),
  listApiCatalog: () => ipcRenderer.invoke("studio:list-api-catalog"),
  renderLibraryExample: (id, source) => ipcRenderer.invoke("studio:render-library-example", id, source),
  setPreviewBounds: (bounds) => ipcRenderer.invoke("studio:set-preview-bounds", bounds),
  showNativePreview: () => ipcRenderer.invoke("studio:show-native-preview"),
  setPreviewVisible: (visible) => ipcRenderer.invoke("studio:set-preview-visible", visible),
  setUiZoom: (factor) => ipcRenderer.invoke("studio:set-ui-zoom", factor),
  captureCamera: () => ipcRenderer.invoke("studio:capture-camera"),
  getObjectKeyframes: () => ipcRenderer.invoke("studio:get-object-keyframes"),
  getSceneDuration: (source, scene) => ipcRenderer.invoke("studio:scene-duration", {source, scene}),
  saveObjectKeyframes: (value) => ipcRenderer.invoke("studio:save-object-keyframes", value),
  getBaseTransforms: () => ipcRenderer.invoke("studio:get-base-transforms"),
  saveBaseTransforms: (value) => ipcRenderer.invoke("studio:save-base-transforms", value),
  planObjectPosition: payload => ipcRenderer.invoke("studio:plan-object-position",payload),
  previewObjectPosition: payload => ipcRenderer.invoke("studio:preview-object-position",payload),
  workbenchPlan: payload => ipcRenderer.invoke("studio:workbench-plan",payload),
  workbenchExecute: payload => ipcRenderer.invoke("studio:workbench-execute",payload),
  focusObject: (name, time, onlyVisible = false) => ipcRenderer.invoke("studio:focus-object", name, time, onlyVisible),
  captureObjectTransform: (target) => ipcRenderer.invoke("studio:capture-object-transform", target),
  setCameraView: (view) => ipcRenderer.invoke("studio:set-camera-view", view),
  setInteractionMode: (mode) => ipcRenderer.invoke("studio:set-interaction-mode", mode),
  setPointLabel: (payload) => ipcRenderer.invoke("studio:set-point-label", payload),
  setObjectVisibility: (payload) => ipcRenderer.invoke("studio:set-object-visibility", payload),
  ensureCharacterAssets: () => ipcRenderer.invoke("studio:ensure-character-assets"),
  beginCharacterTarget: (payload) => ipcRenderer.invoke("studio:begin-character-target", payload),
  startModalTransform: (mode) => ipcRenderer.invoke("studio:start-modal-transform", mode),
  setInteractionShortcuts: (shortcuts) => ipcRenderer.invoke("studio:set-interaction-shortcuts", shortcuts),
  resetSelectedPosition: () => ipcRenderer.invoke("studio:reset-selected-position"),
  undoLiveTransform: () => ipcRenderer.invoke("studio:undo-live-transform"),
  redoLiveTransform: () => ipcRenderer.invoke("studio:redo-live-transform"),
  openAddMenu: (request) => ipcRenderer.invoke("studio:open-add-menu", request),
  showToolMenu: (bounds, mode, pinned = false) => ipcRenderer.invoke("studio:show-tool-menu", bounds, mode, pinned),
  scheduleToolMenuHide: () => ipcRenderer.invoke("studio:schedule-tool-menu-hide"),
  openFloatingMenu: (payload) => ipcRenderer.invoke("studio:open-floating-menu", payload),
  closeFloatingMenu: () => ipcRenderer.invoke("studio:close-floating-menu"),
  readScene: () => ipcRenderer.invoke("studio:read-scene"),
  importSource: () => ipcRenderer.invoke("studio:import-source"),
  importBlender: (payload) => ipcRenderer.invoke("studio:import-blender", payload),
  importGgb: () => ipcRenderer.invoke("studio:import-ggb"),
  saveScene: (content) => ipcRenderer.invoke("studio:save-scene", content),
  undoScene: () => ipcRenderer.invoke("studio:undo-scene"),
  listScenes: () => ipcRenderer.invoke("studio:list-scenes"),
  listExports: () => ipcRenderer.invoke("studio:list-exports"),
  enableLightRendering: () => ipcRenderer.invoke("studio:enable-light-rendering"),
  runScene: (options) => ipcRenderer.invoke("studio:run-scene", options),
  seekLiveScene: (time, options) => ipcRenderer.invoke("studio:seek-live-scene", time, options),
  restartScene: (options) => ipcRenderer.invoke("studio:restart-scene", options),
  setPaused: (paused, playbackIntent = false) => ipcRenderer.invoke("studio:set-paused", paused, playbackIntent),
  togglePause: () => ipcRenderer.invoke("studio:toggle-pause"),
  stopScene: () => ipcRenderer.invoke("studio:stop-scene"),
  requestAI: (input) => ipcRenderer.invoke("studio:request-ai", input),
  cancelAI: () => ipcRenderer.invoke("studio:cancel-ai"),
  applyAIProposal: (id, content) => ipcRenderer.invoke("studio:apply-ai-proposal", id, content),
  rejectAIProposal: (id) => ipcRenderer.invoke("studio:reject-ai-proposal", id),
  inspectCeFilm: () => ipcRenderer.invoke("studio:ce-film-inspect"),
  runCeFilm: (request) => ipcRenderer.invoke("studio:ce-film-run", request),
  generateCeFilmCode: (request) => ipcRenderer.invoke("studio:ce-film-generate-code", request),
  cancelCeFilmGenerate: () => ipcRenderer.invoke("studio:ce-film-cancel-generate"),
  loadCeFilmSettings: () => ipcRenderer.invoke("studio:ce-film-load-settings"),
  saveCeFilmSettings: (request) => ipcRenderer.invoke("studio:ce-film-save-settings", request),
  onCeFilmProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("studio:ce-film-progress", listener);
    return () => ipcRenderer.removeListener("studio:ce-film-progress", listener);
  },
  openExport: (file) => ipcRenderer.invoke("studio:open-export", file),
  checkDeepSeek: (config) => ipcRenderer.invoke("studio:check-deepseek",config),
  saveProvider: (config) => ipcRenderer.invoke("studio:save-provider", config),
  openProject: () => ipcRenderer.invoke("studio:open-project"),
  openRuntimeSetup: () => ipcRenderer.invoke("studio:open-runtime-setup"),
  onLog: (callback) => {
    const listener = (_event, line) => callback(line);
    ipcRenderer.on("studio:log", listener);
    return () => ipcRenderer.removeListener("studio:log", listener);
  },
  onUpdateStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("studio:update-status", listener);
    return () => ipcRenderer.removeListener("studio:update-status", listener);
  },
  on3b1bAnalysis: (callback) => {
    const listener = (_event, analysis) => callback(analysis);
    ipcRenderer.on("studio:3b1b-analysis", listener);
    return () => ipcRenderer.removeListener("studio:3b1b-analysis", listener);
  },
  onAIProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("studio:ai-progress", listener);
    return () => ipcRenderer.removeListener("studio:ai-progress", listener);
  },
  onSceneStatus: (callback) => {
    const listener = (_event, running) => callback(running);
    ipcRenderer.on("studio:scene-status", listener);
    return () => ipcRenderer.removeListener("studio:scene-status", listener);
  },
  onPreviewStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("studio:preview-status", listener);
    return () => ipcRenderer.removeListener("studio:preview-status", listener);
  },
  onPreviewMotion: (callback) => {
    const listener = (_event, moving) => callback(moving);
    ipcRenderer.on("studio:preview-motion", listener);
    return () => ipcRenderer.removeListener("studio:preview-motion", listener);
  },
  onProxyStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("studio:proxy-status", listener);
    return () => ipcRenderer.removeListener("studio:proxy-status", listener);
  },
  onExactFrame: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("studio:exact-frame", listener);
    return () => ipcRenderer.removeListener("studio:exact-frame", listener);
  },
  onLastFrame: (callback) => {
    const listener = (_event, dataUrl) => callback(dataUrl);
    ipcRenderer.on("studio:last-frame", listener);
    return () => ipcRenderer.removeListener("studio:last-frame", listener);
  },
  onPlaybackState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("studio:playback-state", listener);
    return () => ipcRenderer.removeListener("studio:playback-state", listener);
  },
  onLiveTime: (callback) => {
    const listener = (_event, time) => callback(time);
    ipcRenderer.on("studio:live-time", listener);
    return () => ipcRenderer.removeListener("studio:live-time", listener);
  },
  onCameraOrientation: (callback) => {
    const listener = (_event, matrix) => callback(matrix);
    ipcRenderer.on("studio:camera-orientation", listener);
    return () => ipcRenderer.removeListener("studio:camera-orientation", listener);
  },
  onInteractionMode: (callback) => {
    const listener = (_event, mode) => callback(mode);
    ipcRenderer.on("studio:interaction-mode", listener);
    return () => ipcRenderer.removeListener("studio:interaction-mode", listener);
  },
  onTransformHistory: (callback) => {
    const listener = (_event, depth) => callback(depth);
    ipcRenderer.on("studio:transform-history", listener);
    return () => ipcRenderer.removeListener("studio:transform-history", listener);
  },
  onInsertKeyframe: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("studio:insert-keyframe", listener);
    return () => ipcRenderer.removeListener("studio:insert-keyframe", listener);
  },
  onAnnotationRequest: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("studio:annotation-request", listener);
    return () => ipcRenderer.removeListener("studio:annotation-request", listener);
  },
  onAddObjectRequest: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("studio:add-object-request", listener);
    return () => ipcRenderer.removeListener("studio:add-object-request", listener);
  },
  onGeometryEdit: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("studio:geometry-edit", listener);
    return () => ipcRenderer.removeListener("studio:geometry-edit", listener);
  },
  onFloatingMenuAction: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("studio:floating-menu-action", listener);
    return () => ipcRenderer.removeListener("studio:floating-menu-action", listener);
  },
  onPointLabelPrompt: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("studio:point-label-prompt", listener);
    return () => ipcRenderer.removeListener("studio:point-label-prompt", listener);
  },
  onCharacterTarget: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("studio:character-target", listener);
    return () => ipcRenderer.removeListener("studio:character-target", listener);
  },
  onUndoCommand: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("studio:undo-command", listener);
    return () => ipcRenderer.removeListener("studio:undo-command", listener);
  },
  onRedoCommand: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("studio:redo-command", listener);
    return () => ipcRenderer.removeListener("studio:redo-command", listener);
  },
  onBaseTransformsChanged: (callback) => {
    const listener = (_event, change) => callback(change);
    ipcRenderer.on("studio:base-transforms-changed", listener);
    return () => ipcRenderer.removeListener("studio:base-transforms-changed", listener);
  },
  onExportProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("studio:export-progress", listener);
    return () => ipcRenderer.removeListener("studio:export-progress", listener);
  },
  onExportHistory: (callback) => {
    const listener = (_event, history) => callback(history);
    ipcRenderer.on("studio:export-history", listener);
    return () => ipcRenderer.removeListener("studio:export-history", listener);
  },
});

contextBridge.exposeInMainWorld('studioAudio',{load:r=>ipcRenderer.invoke('studio:audio-load',r),save:(r,c)=>ipcRenderer.invoke('studio:audio-save',r,c),add:(r,k,t)=>ipcRenderer.invoke('studio:audio-add',r,k,t)});
