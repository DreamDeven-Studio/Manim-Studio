// Per-animation tqdm percentages are not whole-film progress.
exports.createExportProgress = (duration) => {
  const total = Number.isFinite(duration) && duration > 0 ? duration : null;
  const tails = new Map();
  let renderedTime = -1;
  return { known: total !== null, push(chunk, stream = 'stdout') {
    const text = (tails.get(stream) || '') + String(chunk);
    const lines = text.split(/[\r\n]/);
    tails.set(stream, lines.pop().slice(-512));
    let changed = false;
    for (const line of lines) {
      const match = /^MANIM_STUDIO_EXPORT_TIME:(\d+(?:\.\d+)?)$/.exec(line.trim());
      if (!match) continue;
      const value = Number(match[1]);
      if (!Number.isFinite(value) || value <= renderedTime) continue;
      renderedTime = value; changed = true;
    }
    return changed ? { renderedTime, progressKnown: total !== null,
      progress: total === null ? 0 : Math.min(98, 98 * renderedTime / total) } : null;
  }};
};
