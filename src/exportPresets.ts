export type ExportFormat = "mp4" | "mov" | "webm" | "gif" | "png-sequence";

export type ExportOptions = {
  format: ExportFormat;
  width: number;
  height: number;
  fps: number;
  transparent: boolean;
};

export const EXPORT_FORMATS: Array<{
  id: ExportFormat;
  label: string;
  detail: string;
  supportsTransparency: boolean;
}> = [
  { id: "mp4", label: "MP4 · H.264", detail: "兼容性最好，适合发布和剪辑", supportsTransparency: false },
  { id: "mov", label: "MOV · ProRes", detail: "高质量母版，可保留透明背景", supportsTransparency: true },
  { id: "webm", label: "WebM · VP9", detail: "适合网页，可保留透明背景", supportsTransparency: true },
  { id: "gif", label: "GIF 动图", detail: "适合聊天和文档中的短动画", supportsTransparency: false },
  { id: "png-sequence", label: "PNG 序列", detail: "逐帧图片，适合后期合成与 Blender", supportsTransparency: true },
];

export const RESOLUTION_PRESETS = [
  { id: "480p", label: "480p", width: 854, height: 480 },
  { id: "720p", label: "720p", width: 1280, height: 720 },
  { id: "1080p", label: "1080p", width: 1920, height: 1080 },
  { id: "1440p", label: "2K", width: 2560, height: 1440 },
  { id: "2160p", label: "4K", width: 3840, height: 2160 },
  { id: "vertical", label: "竖屏", width: 1080, height: 1920 },
  { id: "square", label: "方形", width: 1080, height: 1080 },
] as const;

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  format: "mp4",
  width: 1920,
  height: 1080,
  fps: 30,
  transparent: false,
};
