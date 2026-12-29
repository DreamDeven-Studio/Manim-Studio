import { ui } from "./i18n";
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';

type Frame = { runId: string; project: string; scene: string; sequence: number; url: string };
type Input = { type: string; x?: number; y?: number; button?: number; buttons?: number; modifiers?: number; delta?: number; key?: string };
export type MacPreviewAPI = {
  subscribe(callback: (frame: Frame) => void): () => void;
  acknowledge(runId: string, sequence: number): void;
  input(event: Input): void;
};
const modifiers = (event: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }) =>
  (event.shiftKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.altKey ? 4 : 0) | (event.metaKey ? 8 : 0);

export function useMacPreview(project: string, scene: string, enabled: boolean) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const active = useRef(false);
  const heldButton = useRef(0);
  const api = window.studioMacPreview;

  useEffect(() => {
    setReady(false);
    active.current = false;
    if (!enabled || !api) return;
    let disposed = false;
    let newestFrame = "";
    const unsubscribe = api.subscribe(async frame => {
      let bitmap: ImageBitmap | undefined;
      try {
        if (disposed || frame.project !== project || frame.scene !== scene) return;
        const frameKey = `${frame.runId}:${frame.sequence}`;
        newestFrame = frameKey;
        bitmap = await createImageBitmap(await (await fetch(frame.url)).blob());
        const node = canvas.current;
        if (!disposed && node && newestFrame === frameKey) {
          if (node.width !== bitmap.width) node.width = bitmap.width;
          if (node.height !== bitmap.height) node.height = bitmap.height;
          node.getContext('2d', { alpha: false, desynchronized: true })?.drawImage(bitmap, 0, 0);
          node.dataset.frameSequence = String(frame.sequence);
          if (!active.current) {
            active.current = true;
            setReady(true);
          }
        }
      } catch (error) {
        console.error('Mac preview frame decoding failed', error);
      } finally {
        bitmap?.close();
        api.acknowledge(frame.runId, frame.sequence);
      }
    });
    return () => {
      disposed = true;
      active.current = false;
      heldButton.current = 0;
      api.input({ type: 'reset' });
      unsubscribe();
    };
  }, [project, scene, enabled, api]);

  function position(event: { clientX: number; clientY: number }) {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  }
  function pointer(event: PointerEvent<HTMLCanvasElement>, type: 'down' | 'move' | 'up') {
    if (!active.current) return;
    event.preventDefault();
    event.stopPropagation();
    const node = event.currentTarget;
    if (type === 'down') {
      node.closest<HTMLElement>('.viewport')?.focus();
      node.setPointerCapture(event.pointerId);
      heldButton.current = event.altKey || event.button === 1 ? 2 : event.button === 2 ? 4 : 1;
    }
    api.input({ ...position(event), type, button: heldButton.current || 1, modifiers: modifiers(event) });
    if (type === 'up') {
      heldButton.current = 0;
      if (node.hasPointerCapture(event.pointerId)) node.releasePointerCapture(event.pointerId);
    }
  }
  function reset() {
    heldButton.current = 0;
    api?.input({ type: 'reset' });
  }
  function keyboard(event: KeyboardEvent, type: 'keyDown' | 'keyUp') {
    if (!active.current || event.defaultPrevented || event.code === 'Tab' || event.metaKey || event.ctrlKey) return;
    if (!/^(Key[A-Z]|Digit[0-9]|Arrow(Left|Right|Up|Down)|Escape|Enter|Delete|Backspace|Home|End)$/.test(event.code)) return;
    event.preventDefault();
    api.input({ type, key: event.code, modifiers: modifiers(event) });
  }
  useEffect(() => {
    const node = canvas.current;
    if (!node || !enabled) return;
    const wheel = (event: WheelEvent) => {
      if (!active.current) return;
      event.preventDefault();
      event.stopPropagation();
      api.input({ ...position(event), type: 'scroll', delta: -event.deltaY / (event.deltaMode === 1 ? 3 : 100), modifiers: modifiers(event) });
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [enabled, api]);

  return {
    ready,
    reset,
    keyDown: (event: KeyboardEvent) => keyboard(event, 'keyDown'),
    keyUp: (event: KeyboardEvent) => keyboard(event, 'keyUp'),
    element: <canvas ref={canvas} className="mac-live-preview" hidden={!enabled || !ready} role="img" aria-label={ui("ManimGL 实时场景画面")}
      onPointerDown={event => pointer(event, 'down')} onPointerMove={event => pointer(event, 'move')}
      onPointerUp={event => pointer(event, 'up')} onPointerCancel={reset} onLostPointerCapture={reset}
      onContextMenu={event => event.preventDefault()} />,
  };
}
