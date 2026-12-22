/** Keep timeline drags alive outside their small handles and cancel cleanly. */
export function captureTimelinePointer(
  element: Element,
  pointerId: number,
  move: (event: PointerEvent) => void,
  finish: (event: PointerEvent) => void,
  cancel: () => void,
) {
  let active = true;
  const cleanup = () => {
    if (!active) return;
    active = false;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('blur', abort);
    window.removeEventListener('resize', abort);
    element.removeEventListener('lostpointercapture', onCancel);
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
  };
  const abort = () => { if (active) { cleanup(); cancel(); } };
  const onMove = (event: PointerEvent) => { if (event.pointerId === pointerId) move(event); };
  const onUp = (event: PointerEvent) => { if (event.pointerId === pointerId) { cleanup(); finish(event); } };
  const onCancel = (event: Event) => { if ((event as PointerEvent).pointerId === pointerId) abort(); };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('blur', abort);
  window.addEventListener('resize', abort);
  element.addEventListener('lostpointercapture', onCancel);
  try { element.setPointerCapture(pointerId); } catch { /* Window listeners remain available if capture is unavailable. */ }
  return abort;
}
