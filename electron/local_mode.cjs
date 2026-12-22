function localModeFor({ platform, isPackaged, metadata = {}, env = {} }) {
  if (platform !== 'darwin') return false;
  return isPackaged ? metadata.studioLocalMode === true : env.MANIM_STUDIO_LOCAL_MODE === '1';
}

module.exports = { localModeFor };
