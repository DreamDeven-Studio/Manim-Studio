import { useLayoutEffect, useRef } from 'react';

// Keep keyboard navigation inside a modal and return it to the invoking control.
export function useModalFocus(onClose?: () => void, disabled = false, enabled = true) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const blocked = useRef(disabled);
  close.current = onClose;
  blocked.current = disabled;

  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !enabled) return;
    const previous = document.activeElement as HTMLElement | null;
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', 'true');
    if (!element.hasAttribute('aria-labelledby')) element.setAttribute('aria-label', element.querySelector('.dialog-heading, header, h2')?.textContent?.trim() || '对话框');
    element.tabIndex = -1;
    const controls = () => Array.from(element.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]'))
      .filter(control => control.tabIndex >= 0 && !control.matches(':disabled, [hidden]') && control.getClientRects().length > 0);
    if (!element.contains(document.activeElement)) (element.querySelector<HTMLElement>('[autofocus]') || controls()[0] || element).focus();
    const keydown = (event: KeyboardEvent) => {
      const dialogs = document.querySelectorAll('[aria-modal="true"]');
      if (dialogs[dialogs.length - 1] !== element || event.defaultPrevented) return;
      if (event.key === 'Escape' && close.current && !blocked.current) {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      }
      if (event.key !== 'Tab') return;
      const items = controls();
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (index < 0 || (!event.shiftKey && index === items.length - 1) || (event.shiftKey && index === 0)) {
        event.preventDefault();
        const next = event.shiftKey ? items[items.length - 1] : items[0];
        (next || element).focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
    };
  }, [enabled]);
  return root;
}
