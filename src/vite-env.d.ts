/// <reference types="vite/client" />

declare global {
  type ProviderKind = "codex" | "openai-compatible" | "official";
  type PreviewQuality = "low" | "medium" | "high" | "ultra";
  type InteractionMode = "view" | "select" | "annotate" | "point" | "point_on_object" | "segment" | "line" | "dashed" | "arrow" | "polygon" | "circle" | "polyline" | "square" | "rectangle" | "edge" | "move" | "rotate" | "scale";
  type ExportFormat = "mp4" | "mov" | "webm" | "gif" | "png-sequence";
  interface ExportOptions { format: ExportFormat; width: number; height: number; fps: number; transparent: boolean; }
  /** 「一句话 → 成片」的 Manim CE 管线（独立于 ManimGL 的 AI 链路）。 */
  interface CeFilmInspection {
    ok: boolean;
    ce: { ok: boolean; root: string | null; missing: string[] };
    narration: { ok: boolean; root: string | null; missing: string[] };
    tools: { ffmpeg: string | null; ffprobe: string | null; latexBin: string | null };
  }
  interface CeFilmRequest {
    sceneFile?: string;
    sceneClass: string;
    narration: string;
    name?: string;
    quality?: "ql" | "qm" | "qh" | "qk";
    reference?: string;
    freezeTail?: boolean;
  }
  interface CeFilmResult {
    ok: boolean;
    message?: string;
    film: { video: string; srt: string | null; duration: number; srtBurnedIn: boolean; videoReencoded: boolean; freezeTailApplied: boolean };
    voice: { path: string; duration: number; reference: string };
    screen: { path: string; duration: number; natural: number; tailHold: number; quality: string };
    elapsedSeconds: number;
  }
  interface CeFilmCodeResult {
    ok: boolean;
    message?: string;
    content?: string;
    question?: string;
    repairs?: number;
    validation?: { ok: boolean; engine?: string; version?: string; scenes?: string[] };
  }
  interface CeFilmSettings {
    ok: boolean;
    narration: string;
    sceneClass: string;
    name: string;
    quality: string;
    savedAt?: string;
  }
  interface ObjectEdgeBindingKey { parentName: string; memberIndex: number; edgeIndex: number; alpha: number; }
  interface ObjectTransformKeyframe { id: string; time: number; matrix: number[]; rateFunc: string; visible?: boolean; motionPath?: "linear" | "edge"; edgeDirection?: "shortest" | "clockwise" | "counterclockwise"; transition?: "smooth" | "instant"; edgeBinding?: ObjectEdgeBindingKey; }
  interface GeometryEditRequest {
    kind: "point-binding" | "connection-style" | "circle-plane" | "point-label" | "object-visibility" | "object-delete" | "cancel-created-points";
    name?: string;
    names?: string[];
    parent?: string | null;
    edgeMember?: number;
    edgeIndex?: number;
    edgeAlpha?: number;
    style?: "line" | "dashed" | "arrow" | "smooth";
    normal?: number[];
    label?: string;
    visible?: boolean;
  }
  interface AnnotationRequest {
    content?: string;
    world: number[];
    fixed: number[];
    target: string | null;
    targetType: string | null;
    edgeMember?: number;
    edgeIndex?: number;
    edgeAlpha?: number;
    name?: string;
    liveCommitted?: boolean;
    worldPoints?: number[][];
    targets?: string[];
    connectionStyle?: "line" | "dashed" | "arrow" | "smooth" | "segment" | "infinite_line" | "polygon" | "circle" | "square" | "rectangle";
    circleNormal?: number[];
    parts?: Array<AnnotationRequest & { kind: string }>;
    shape?: "square" | "rectangle";
    internalVertices?: string[];
  }

  interface StudioFont { id:string; family:string; label:string; source:string; }
  interface StudioConfig {
    uiFont?:string; videoFont?:string; uiFontCss?:string;
    candidate?: boolean;
    provider: ProviderKind;
    baseUrl: string;
    model: string;
    language: string;
    apiKeyConfigured: boolean;
    projectName: string;
    projectPath: string;
    runtimeReady: boolean;
    latexReady: boolean;
    manimglPath: string | null;
    codexPath: string | null;
    uiZoom: number;
  }

  interface ProjectInfo {
    name: string;
    displayName?: string;
    order?: number;
    folder?: string | null;
    archived: boolean;
    pinned?: boolean;
    pinnedAt?: number;
    createdAt: string;
    updatedAt: string;
    thumbnail: string | null;
    thumbnailError?: string | null;
  }

  interface TrashInfo { id: string; name: string; kind?: 'folder'; count?: number; }
  interface ProjectList { projects: ProjectInfo[]; trash: TrashInfo[]; folders?: string[]; folderSettings?: Record<string,{pinned?:boolean;pinnedAt?:number;archived?:boolean}>; }
  interface ImportedDependency { kind: "pi-creature" | "asset"; name: string; target: string; placeholder?: boolean; }
  interface DependencyReport { version: number; checkedAt: string; resolved: Array<{ kind: string; name: string; source: string }>; missing: ImportedDependency[]; placeholders: ImportedDependency[]; }
  interface ThreeBlueOneBrownCatalogResult extends CommandResult { years?: string[]; projects?: string[]; selectedYear?: string | null; selectedProject?: string | null; sourceFiles?: string[]; selectedEntry?: string | null; }
  interface ThreeBlueOneBrownSceneInsight { name: string; title: string; category: "teaching" | "dialogue" | "supplement" | "transition" | "ending"; categoryLabel: string; importance: number; summary: string; originalIndex: number; base?: string; }
  interface ThreeBlueOneBrownProjectAnalysis { id: string; year: string; project: string; entry: string; title: string; summary: string; analyzer: "rules" | "ai"; analyzedAt: string; sourceHash: string; scenes: ThreeBlueOneBrownSceneInsight[]; source?: string; }

  interface ExportRecord {
    id: string;
    sceneName: string;
    quality: PreviewQuality;
    status: "rendering" | "completed" | "failed" | "cancelled";
    progress: number;
    progressKnown?: boolean;
    renderedTime?: number;
    error?: string;
    createdAt: string;
    finishedAt?: string;
    file: string | null;
    format?: ExportFormat;
    width?: number;
    height?: number;
    fps?: number;
    transparent?: boolean;
  }

  interface AIProposal {
    id: string;
    input: string;
    baseHash: string;
    baseContent: string;
    proposedContent: string;
    createdAt: string;
    status: string;
  }

  interface CommandResult {
    ok: boolean;
    message: string;
    code?: string;
    missing?: ImportedDependency[];
    content?: string;
    scenes?: string[];
    conflict?: boolean;
    currentContent?: string;
  }

  interface AIProgress {
    active: boolean;
    phase: "connecting" | "retrying" | "thinking" | "analyzing" | "editing" | "verifying" | "slow" | "cancelling" | "cancelled" | "completed" | "failed" | "working";
    message: string;
    startedAt: number;
    elapsedMs: number;
  }

  interface UpdateStatus {
    ok?: boolean;
    state: "idle" | "checking" | "current" | "available" | "downloading" | "downloaded" | "installing" | "error";
    currentVersion: string;
    latestVersion: string;
    progress?: number;
    updateKind?: "core" | "full";
    downloadSize?: number;
    message: string;
    releaseUrl?: string;
  }

  interface ProjectSnapshot extends CommandResult {
    starter?: string;
    storageIssue?: string;
    lightRendering?: boolean;
    config: StudioConfig;
    content: string;
    lastFrame: string | null;
    scenes: string[];
    defaultScene: string;
    sceneAnalysis: ThreeBlueOneBrownProjectAnalysis | null;
    exports: ExportRecord[];
  }

  interface RuntimeStatus { supported: boolean; id: string; state: 'idle' | 'checking' | 'missing' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'; missing: string[]; components: string[]; downloaded: number; size: number; unpackedSize: number; location: string; available: boolean; message: string; latexOptional: boolean; optionalMissing?: string[]; }
  interface StudioAPI {
    planObjectDeletion(source: string,target: string,scene: string): Promise<{ok:boolean;source?:string;targets?:string[];message?:string}>;
    inspectRuntime(): Promise<RuntimeStatus>;
    installRuntime(id: string): Promise<RuntimeStatus>;
    cancelRuntime(): Promise<RuntimeStatus>;
    onRuntimeStatus(callback: (status: RuntimeStatus) => void): () => void;
    onRuntimeSetupRequested(callback: () => void): () => void;
    startupHealth(ok: boolean): Promise<{ ok: boolean }>;
    setPreviewQuality(quality:PreviewQuality):Promise<{ok:boolean}>;
    getConfig(): Promise<StudioConfig>;
    getAppVersion(): Promise<string>;
    checkForUpdates(): Promise<UpdateStatus>;
    getUpdateStatus(): Promise<UpdateStatus>;
    downloadUpdate(): Promise<UpdateStatus>;
    onUpdatePrepare(callback: (id: string) => void): () => void;
    onUpdateRelease(callback: () => void): () => void;
    updatePrepared(id: string, state: { ok: boolean }): void;
    installUpdate(): Promise<UpdateStatus>;
    listProjects(): Promise<ProjectList>;
    createProjectFolder(name: string): Promise<CommandResult & {name?: string; data?: ProjectList}>;
    updateProjectFolder(name: string, changes: {pinned?:boolean;archived?:boolean}): Promise<CommandResult & {data?:ProjectList}>;
    renameProjectFolder(name: string, target: string): Promise<CommandResult & {name?:string;data?:ProjectList}>;
    setProjectFolder(name: string, folder: string | null): Promise<CommandResult & {data?: ProjectList}>;
    createProject(name: string, starter?: string): Promise<CommandResult & { name?: string; data?: ProjectList }>;
    browse3b1b(url: string): Promise<ThreeBlueOneBrownCatalogResult>;
    list3b1bYear(year: string): Promise<CommandResult & { projects?: string[] }>;
    list3b1bFiles(year: string, project: string): Promise<CommandResult & { sourceFiles?: string[] }>;
    inspect3b1bProject(year: string, project: string, entry?: string): Promise<CommandResult & { analysis?: ThreeBlueOneBrownProjectAnalysis }>;
    import3b1b(request: { year: string; project: string; entry: string; name?: string; analysis?: ThreeBlueOneBrownProjectAnalysis | null }): Promise<CommandResult & { name?: string; data?: ProjectList; dependencies?: DependencyReport }>;
    resolve3b1bDependencies(name: string, placeholders?: boolean): Promise<CommandResult & { report?: DependencyReport }>;
    duplicateProject(name: string): Promise<CommandResult & { name?: string; data?: ProjectList }>;
    renameProject(name: string, nextName: string): Promise<CommandResult & { name?: string; data?: ProjectList }>;
    archiveProject(name: string, archived: boolean): Promise<CommandResult & { data?: ProjectList }>;
    pinProject(name: string, pinned: boolean): Promise<CommandResult & { data?: ProjectList }>;
    trashProject(name: string): Promise<CommandResult & { data?: ProjectList }>;
    trashProjectFolder(name: string): Promise<CommandResult & { data?: ProjectList }>;
    restoreProject(id: string): Promise<CommandResult & { name?: string; data?: ProjectList }>;
    selectProject(name: string): Promise<ProjectSnapshot>;
    getLastFrame(): Promise<string | null>;
    onReplayRequest(callback:()=>void):()=>void;
    getProxy(sceneName?: string, quality?:PreviewQuality): Promise<string | null>;
    generateProxy(sceneName: string, quality?:PreviewQuality): Promise<CommandResult>;
    seekExactFrame(sceneName: string, time: number, source: string, mode?: "draft" | "exact"): Promise<CommandResult>;
    listAnimationCatalog(): Promise<Array<{ name: string; module: string }>>;
    listApiCatalog(): Promise<Array<{ name: string; module: string; kind: string; bases: string[]; signature: string; parameters: string[]; methods: string[]; complexity: number }>>;
    renderLibraryExample(id: string, source: string): Promise<{ ok: boolean; message: string; url?: string }>;
    showQualityMenu(bounds:{x:number;y:number;width:number;height:number},current:string):Promise<"low"|"medium"|"high"|"ultra"|null>;
    showTooltip?(tip: {text:string;x:number;y:number}|null): void;
    setPreviewBounds(bounds: { x: number; y: number; width: number; height: number }): Promise<void>;
    showNativePreview(): Promise<{ ok: boolean }>;
    setPreviewVisible(visible: boolean): Promise<void>;
    setUiZoom(factor: number): Promise<number>;
    workbenchPlan(payload: Record<string,unknown>): Promise<CommandResult & {source?:string;parameters?:{name:string;value:number;owner?:string;label?:string;description?:string}[]}>;
    workbenchExecute(payload: Record<string,unknown>): Promise<CommandResult & {reused?:boolean}>;
    captureCamera(): Promise<CommandResult & { pose?: string }>;
    getObjectKeyframes(): Promise<{ version: number; objects: Record<string, ObjectTransformKeyframe[]> }>;
    getSceneDuration(source: string, scene: string): Promise<{duration: number | null; appearances?: Record<string,number>;objects?:Array<{name:string;type:string;line:number;label?:string;description?:string}>}>;
    saveObjectKeyframes(value: { version: number; objects: Record<string, ObjectTransformKeyframe[]> }): Promise<CommandResult>;
    getBaseTransforms(): Promise<{ version: number; objects: Record<string, number[]> }>;
    saveBaseTransforms(value: { version: number; objects: Record<string, number[]> }): Promise<CommandResult>;
    planObjectPosition(payload: {source:string;target:string;scene:string;x:number;y:number}): Promise<{ok:boolean;source?:string;message?:string}>;
    previewObjectPosition(payload:{target:string;gesture:string;x:number;y:number;originX:number;originY:number}): Promise<CommandResult>;
    focusObject(target: string, time: number, onlyVisible?: boolean): Promise<CommandResult & {visible?: boolean}>;
    captureObjectTransform(target?: string): Promise<CommandResult & { name?: string; matrix?: number[]; edgeBinding?: ObjectEdgeBindingKey }>;
    setCameraView(view: "front" | "back" | "left" | "right" | "top" | "bottom" | "center"): Promise<CommandResult>;
    setInteractionMode(mode: "view" | "select" | "annotate" | "point" | "point_on_object" | "segment" | "line" | "dashed" | "arrow" | "polygon" | "circle" | "polyline" | "square" | "rectangle" | "edge" | "move" | "rotate" | "scale"): Promise<CommandResult & { mode?: string }>;    setPointLabel(payload: { name: string; text: string; visible: boolean }): Promise<CommandResult>;
    setObjectVisibility(payload: { name: string; visible: boolean }): Promise<CommandResult>;
    ensureCharacterAssets(): Promise<CommandResult>;
    beginCharacterTarget(payload: { character: string; action: "look" | "point"; time: number }): Promise<CommandResult>;

    startModalTransform(mode: "move" | "rotate" | "scale"): Promise<CommandResult>;
    setInteractionShortcuts(shortcuts: Record<"view" | "select" | "move" | "rotate" | "scale", string>): Promise<CommandResult>;
    resetSelectedPosition(): Promise<CommandResult>;
    undoLiveTransform(): Promise<CommandResult>;
    redoLiveTransform(): Promise<CommandResult>;
    openAddMenu(request: AnnotationRequest): Promise<CommandResult>;
    showToolMenu(bounds: { x: number; y: number; width: number; height: number }, mode: InteractionMode, pinned?: boolean): Promise<void>;
    scheduleToolMenuHide(): Promise<void>;
    openFloatingMenu(payload: Record<string, unknown>): Promise<CommandResult>;
    closeFloatingMenu(): Promise<CommandResult>;
    readScene(): Promise<string>;
    importSource(): Promise<CommandResult & {canceled?:boolean; name?:string; data?:ProjectList}>;
    importBlender(payload: { source: string; scene: string; fps: number; projectName: string }): Promise<CommandResult & { canceled?: boolean; content?: string; frameCount?: number }>;
    importGgb(): Promise<CommandResult & { canceled?: boolean; content?: string; scenes?: string[]; importId?: string; summary?: { objectCount: number; commandCount: number; assetCount: number; scriptCount: number } }>;
    saveScene(content: string): Promise<CommandResult>;
    undoScene(): Promise<CommandResult>;
    listScenes(): Promise<string[]>;
    listExports(): Promise<ExportRecord[]>;
    enableLightRendering(): Promise<CommandResult>;
    runScene(options?: { exportVideo?: boolean; sceneName?: string; quality?: PreviewQuality; exportOptions?: ExportOptions; startTime?: number; startPaused?: boolean; timelineDuration?: number }): Promise<CommandResult>;
    seekLiveScene(time: number, options?: { sceneName?: string; quality?: PreviewQuality; startPaused?: boolean; timelineDuration?: number; reuseOnly?: boolean }): Promise<CommandResult & { reused?: boolean }>;
    restartScene(options?: { sceneName?: string; quality?: PreviewQuality; startTime?: number; startPaused?: boolean; timelineDuration?: number }): Promise<CommandResult>;
    setPaused(paused: boolean, playbackIntent?: boolean): Promise<CommandResult & { paused?: boolean }>;
    togglePause(): Promise<CommandResult & { paused?: boolean }>;
    stopScene(): Promise<CommandResult>;
    requestAI(input: string): Promise<CommandResult & { proposal?: AIProposal; question?: string }>;
    cancelAI(): Promise<CommandResult>;
    applyAIProposal(id: string, content: string): Promise<CommandResult>;
    rejectAIProposal(id: string): Promise<CommandResult>;
    inspectCeFilm(): Promise<CeFilmInspection>;
    runCeFilm(request: CeFilmRequest): Promise<CeFilmResult>;
    generateCeFilmCode(request: { input: string; baseContent?: string }): Promise<CeFilmCodeResult>;
    cancelCeFilmGenerate(): Promise<CommandResult>;
    loadCeFilmSettings(): Promise<CeFilmSettings>;
    saveCeFilmSettings(request: { narration: string; sceneClass: string; name: string; quality: string }): Promise<CommandResult & { file?: string; savedAt?: string }>;
    onCeFilmProgress(callback: (progress: AIProgress) => void): () => void;
    openExport(file: string): Promise<boolean>;
    listFonts():Promise<StudioFont[]>;
    fontCss(id:string):Promise<string>;
    importFont():Promise<{id:string;fonts:StudioFont[]}|null>;
    checkDeepSeek(config: { baseUrl:string; model:string; apiKey:string }): Promise<{ok:boolean;message:string}>;
    saveProvider(config: { clearKey?:boolean; uiFont?:string; videoFont?:string; provider: ProviderKind; baseUrl: string; model: string; language?: string; apiKey?: string }): Promise<StudioConfig>;
    openProject(): Promise<void>;
    openRuntimeSetup(): Promise<void>;
    onLog(callback: (line: string) => void): () => void;
    onUpdateStatus(callback: (status: UpdateStatus) => void): () => void;
    on3b1bAnalysis(callback: (analysis: ThreeBlueOneBrownProjectAnalysis) => void): () => void;
    onAIProgress(callback: (progress: AIProgress) => void): () => void;
    onSceneStatus(callback: (running: boolean) => void): () => void;
    onPreviewStatus(callback: (status: { embedded: boolean; message: string; runId?: string | null; startTime?: number | null }) => void): () => void;
    onPreviewMotion(callback: (moving: boolean) => void): () => void;
    onProxyStatus(callback: (status: { status: "idle" | "rendering" | "ready" | "failed"; message: string; url: string | null }) => void): () => void;
    onExactFrame(callback: (status: { status: "rendering" | "ready" | "failed"; requestId: number; message: string; url: string | null; time: number; renderMs: number; mode?: "draft" | "exact"; approximate?: boolean; cachedTime?: number; clear?: boolean; code?: string; missing?: ThreeBlueOneBrownDependency[] }) => void): () => void;
    onLastFrame(callback: (dataUrl: string) => void): () => void;
    onPlaybackState(callback: (state: { running: boolean; paused: boolean; completed?: boolean; time?: number | null; exporting: boolean; sceneName: string | null; quality: PreviewQuality | null }) => void): () => void;
    onLiveTime(callback: (status: { time: number; runId?: string | null; startTime?: number | null }) => void): () => void;
    onCameraOrientation(callback: (matrix: number[]) => void): () => void;
    onInteractionMode(callback: (mode: "view" | "select" | "annotate" | "point" | "point_on_object" | "segment" | "line" | "polygon" | "circle" | "polyline" | "square" | "rectangle" | "edge" | "move" | "rotate" | "scale") => void): () => void;
    onTransformHistory(callback: (depth: number) => void): () => void;
    onBaseTransformsChanged(callback: (change: { before: Record<string, number[]>; after: Record<string, number[]> }) => void): () => void;
    onInsertKeyframe(callback: () => void): () => void;
    onUndoCommand(callback: () => void): () => void;
    onRedoCommand(callback: () => void): () => void;
    onAnnotationRequest?(callback: (payload: AnnotationRequest) => void): () => void;
    onAddObjectRequest?(callback: (payload: AnnotationRequest & { kind: string; mode?: "add" | "edit" }) => void): () => void;
    onGeometryEdit?(callback: (payload: GeometryEditRequest) => void): () => void;
    onFloatingMenuAction?(callback: (payload: { action: string; target?: string; id?: string; patch?: Partial<ObjectTransformKeyframe>; rateFunc?: string; characterAction?: string; expression?: "neutral" | "happy" | "angry"; enabled?: boolean; time?: number; text?: string }) => void): () => void;
    onPointLabelPrompt?(callback: (payload: { name: string; label: string; visible: boolean }) => void): () => void;
    onCharacterTarget?(callback: (payload: { character: string; action: "look" | "point"; time: number; target?: string; point: number[]; canceled?: boolean }) => void): () => void;
    onExportProgress(callback: (progress: { active: boolean } & ExportRecord) => void): () => void;
    onExportHistory(callback: (history: ExportRecord[]) => void): () => void;
  }

  interface Window { studioMacPreview: import("./useMacPreview").MacPreviewAPI; studioDocument: { update(state: { dirty: boolean; busy: boolean; name: string }): void; onCloseSave(callback: () => Promise<{ ok: boolean }>): () => void }; studioPlatform: string; studioMenu: { update(state: { studio: boolean; blocked: boolean; shortcuts: Record<string, string> }): void; subscribe(callback: (command: string) => void): () => void }; studio: StudioAPI; studioLocalMode: boolean; studioStore?: boolean; }
}

export {};
