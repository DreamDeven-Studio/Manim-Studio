// Decoded frames are disposable, bounded preview data. Native rendering remains authoritative.
export function useScrubPreview(React, options) {
  const { project, scene, source, dirty, paused, enabled, hybrid, keys, font, onPreview } = options;
  const video = React.useRef(null), canvas = React.useRef(null);
  const state = React.useRef({ target: 0, dragging: false, usable: false, shown: false, queue: [], timer: null });
  const frames = React.useRef(new Map());
  const [url, setUrl] = React.useState(null), [shown, setShown] = React.useState(false);
  const identity = JSON.stringify([project, scene, source, keys, font]);
  const current = React.useRef(identity); current.current = identity;
  const latest = React.useRef(options); latest.current = options;
  const callback = React.useRef(onPreview); callback.current = onPreview;
  function stopPrefetch() { clearTimeout(state.current.timer); state.current.timer = null; state.current.queue = []; }
  function clearFrames() {
    stopPrefetch();
    state.current.presented = false;
    for (const frame of frames.current.values()) frame.width = frame.height = 0;
    frames.current.clear();
  }
  React.useEffect(() => {
    clearFrames();
    state.current = { target: 0, dragging: false, usable: false, shown: false, queue: [], timer: null };
    setUrl(null); setShown(false);
    return clearFrames;
  }, [identity, dirty]);
  React.useEffect(() => {
    if (!enabled || dirty) return;
    let cancelled = false, timer;
    const refresh = async (generate = false) => {
      const cached = await window.studio.getProxy(scene, 'low');
      if (cancelled || current.current !== identity) return;
      if (cached) { setUrl(cached); return true; }
      else if (generate && !state.current.dragging) await window.studio.generateProxy(scene, 'low', { background: true });
    };
    const off = window.studio.onProxyStatus(status => { if (status.status === 'ready') void refresh().catch(() => {}); });
    // Prepare progressively in the background; playback and seeking preserve this job.
    const prepare = async () => {
      let ready = false;
      try { ready = await refresh(true); } catch { /* Retry only while idle. */ }
      if (!cancelled && !ready) timer = setTimeout(prepare, 2500);
    };
    timer = setTimeout(prepare, 2000);
    void refresh().catch(() => {});
    return () => { cancelled = true; clearTimeout(timer); off(); };
  }, [identity, dirty, enabled]);
  React.useEffect(() => {
    if (!hybrid) { state.current.shown = false; state.current.dragging = false; }
  }, [hybrid]);
  React.useEffect(() => { if (!paused || !enabled) stopPrefetch(); }, [paused, enabled]);
  const clamp = t => Math.min(Math.max(0, t), Math.max(0, (video.current?.duration || 0) - 1 / 60));
  const key = t => Math.round(t * 30);
  function remember() {
    const node = video.current;
    if (!node || node.readyState < 2 || node.seeking || !node.videoWidth) return;
    const k = key(node.currentTime);
    if (frames.current.has(k)) return;
    const frame = document.createElement('canvas');
    const scale = Math.min(1, 512 / node.videoWidth, 288 / node.videoHeight);
    frame.width = Math.max(1, Math.round(node.videoWidth * scale));
    frame.height = Math.max(1, Math.round(node.videoHeight * scale));
    try { frame.getContext('2d').drawImage(node, 0, 0, frame.width, frame.height); }
    catch { frame.width = frame.height = 0; return; }
    frames.current.set(k, frame);
    // At most 36 MiB of RGBA frame pixels; canvas/decoder overhead is additional.
    while (frames.current.size > 64) {
      const oldest = frames.current.keys().next().value, old = frames.current.get(oldest);
      frames.current.delete(oldest); old.width = old.height = 0;
    }
  }
  function drawNearest(target) {
    let best, distance = Infinity;
    for (const k of frames.current.keys()) {
      const d = Math.abs(k / 30 - target);
      if (d < distance) { distance = d; best = k; }
    }
    // Only show a nearby approximation while the requested frame is decoding.
    if (distance > .1 || best === undefined || !canvas.current) return false;
    const frame = frames.current.get(best), output = canvas.current;
    frames.current.delete(best); frames.current.set(best, frame);
    if (output.width !== frame.width) output.width = frame.width;
    if (output.height !== frame.height) output.height = frame.height;
    output.getContext('2d').drawImage(frame, 0, 0);
    output.dataset.frameTime = String(best / 30);
    output.dataset.targetTime = String(target);
    output.dataset.drawnAt = String(performance.now());
    state.current.presented = true;
    state.current.shown = true; setShown(true); callback.current(true);
    return true;
  }
  function warmNearby() {
    stopPrefetch();
    if (state.current.dragging || !latest.current.paused || !latest.current.enabled) return;
    const target = state.current.target;
    state.current.queue = [1,-1,2,-2,3,-3,5,-5,8,-8].map(n => clamp(target + n / 30));
    state.current.timer = setTimeout(prefetch, 80);
  }
  function prefetch() {
    const node = video.current, s = state.current;
    if (!node || node.seeking || !s.usable || !latest.current.paused || !latest.current.enabled || latest.current.dirty) return;
    while (s.queue.length) {
      const t = s.queue.shift();
      if (frames.current.has(key(t))) continue;
      s.prefetching = true; node.currentTime = t; return;
    }
  }
  function pump() {
    const node = video.current, s = state.current;
    if (!node || !s.usable || (!s.dragging && !s.shown)) return;
    s.prefetching = false;
    const target = clamp(s.target);
    if (Math.abs(node.currentTime - target) > 1 / 120) node.currentTime = target;
    else if (!node.seeking) { remember(); drawNearest(target); warmNearby(); }
  }
  function decoded() {
    const s = state.current;
    if (!s.usable) return;
    remember();
    if (s.prefetching) { s.prefetching = false; prefetch(); return; }
    if (!s.dragging && !s.shown) return;
    // A superseded decode may enter the cache, but must not overwrite a newer request.
    if (Math.abs(video.current.currentTime - clamp(s.target)) > 1 / 120) { pump(); return; }
    drawNearest(clamp(s.target)); warmNearby();
  }
  function scrub(time) {
    const s = state.current;
    if (dirty || !enabled || !url || !s.usable || !video.current) return false;
    stopPrefetch(); s.prefetching = false;
    if (!s.dragging) void window.studio.setPaused(true);
    s.dragging = true; s.target = Math.max(0, time);
    drawNearest(clamp(s.target)); pump(); return true;
  }
  function finish(time) {
    const s = state.current;
    if (s.usable && (s.dragging || s.shown)) {
      stopPrefetch(); s.prefetching = false; s.target = Math.max(0, time); s.shown = true; s.dragging = false;
      drawNearest(clamp(s.target)); pump(); return s.presented === true;
    }
    s.dragging = false; return false;
  }
  function cancel() {
    stopPrefetch(); state.current.prefetching = false;
    state.current.dragging = false; state.current.shown = false;
    // Keep the last decoded canvas as a backing surface while the native child is shown asynchronously.
    video.current?.pause(); callback.current(false);
  }
  const element = React.createElement(React.Fragment, null,
    React.createElement('video', {
      key: url || 'empty', ref: video, src: url || undefined, crossOrigin: 'anonymous', muted: true, playsInline: true, preload: 'auto',
      className: 'studio-scrub-video', style: { display: 'none' },
      onLoadedData: () => { state.current.usable = true; remember(); pump(); },
      onError: () => { state.current.usable = false; state.current.shown = false; clearFrames(); setShown(false); callback.current(false); },
      onSeeked: decoded
    }),
    React.createElement('canvas', {
      ref: canvas, className: 'studio-scrub-canvas', 'aria-label': '时间轴拖动预览',
      style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', zIndex: 4, visibility: shown && enabled && !dirty ? 'visible' : 'hidden' }
    })
  );
  function releaseFrame() { setShown(false); }
  return { scrub, finish, cancel, releaseFrame, element, hasFrame: shown && enabled && !dirty };
}

