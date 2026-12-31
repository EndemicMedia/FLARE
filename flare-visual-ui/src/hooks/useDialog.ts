/** Keyboard behaviour of a modal dialog: Escape closes, Tab stays inside, focus returns. */
import { useEffect, useRef, useState, type RefObject } from 'react';

const FOCUSABLE = 'button, input, select, textarea, summary, a[href], [tabindex]';

export function useDialog<T extends HTMLElement>(onClose: () => void): RefObject<T | null> {
  const dialog = useRef<T>(null);
  const close = useRef(onClose);
  // Read while rendering: an autofocused field takes the focus before any effect runs.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const element = dialog.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab' || !element) return;
      const items = [...element.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (item) =>
          item.tabIndex >= 0 &&
          !item.matches(':disabled') &&
          // Inside a folded section only its summary can be reached.
          (item.tagName === 'SUMMARY' || !item.closest('details:not([open])'))
      );
      const first = items[0];
      const last = items[items.length - 1];
      if (!first) return;
      const inside = element.contains(document.activeElement);
      if (e.shiftKey && (!inside || document.activeElement === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      // Only when the dialog is really gone (development mounts effects twice).
      queueMicrotask(() => {
        if (!element?.isConnected) opener?.focus();
      });
    };
  }, [opener]);

  return dialog;
}
