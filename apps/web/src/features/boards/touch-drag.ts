import { useEffect, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

export type BoardDrag = { kind: 'post' | 'section'; id: string };
export type BoardDrop = { sectionId: string; beforePostId?: string };

/** Pointer Events share the desktop drop path. Native scrolling remains available until the hold wins. */
export function useTouchDrag(enabled: boolean, onStart: (drag: BoardDrag) => void, onTarget: (id: string | null) => void, onDrop: (drag: BoardDrag, target: BoardDrop) => void, onEnd: () => void) {
  const cancel = useRef<(() => void) | null>(null), suppressClick = useRef(false);
  const callbacks = useRef({ onStart, onTarget, onDrop, onEnd });
  useLayoutEffect(() => { callbacks.current = { onStart, onTarget, onDrop, onEnd }; });
  useEffect(() => { if (!enabled) cancel.current?.(); return () => cancel.current?.(); }, [enabled]);
  useEffect(() => {
    const click = (event: MouseEvent) => { if (suppressClick.current) { event.preventDefault(); event.stopImmediatePropagation(); suppressClick.current = false; } };
    // Clear suppression on a fresh gesture, but swallow the synthetic click after a long press.
    const down = () => { suppressClick.current = false; };
    document.addEventListener('click', click, true); document.addEventListener('pointerdown', down, true);
    return () => { document.removeEventListener('click', click, true); document.removeEventListener('pointerdown', down, true); };
  }, []);
  return (event: ReactPointerEvent<HTMLElement>, drag: BoardDrag) => {
    if (!enabled || !['touch', 'pen'].includes(event.pointerType) || event.isPrimary === false || event.button !== 0) return;
    const interactive = (event.target as Element).closest('a,button,input,textarea,select,summary,iframe,audio[controls],[contenteditable="true"]');
    if (interactive && !interactive.classList.contains('boards-section-rename')) return;
    cancel.current?.();
    const element = event.currentTarget, pointerId = event.pointerId, x = event.clientX, y = event.clientY;
    const originalTransform = element.style.transform;
    let active = false;
    const hit = (clientX: number, clientY: number): BoardDrop | null => {
      const point = document.elementFromPoint?.(clientX, clientY), column = point?.closest<HTMLElement>('[data-drop-section]');
      if (!column || !element.closest('.boards-workspace')?.contains(column)) return null;
      const sectionId = column.dataset.dropSection!;
      if (drag.kind === 'section' && !sectionId) return null;
      return { sectionId, beforePostId: drag.kind === 'post' ? point?.closest<HTMLElement>('[data-post-id]')?.dataset.postId : undefined };
    };
    const timer = setTimeout(() => {
      if (!element.isConnected) { finish(); return; }
      active = true; suppressClick.current = true; element.classList.add('board-touch-dragging');
      window.getSelection()?.removeAllRanges(); callbacks.current.onStart(drag);
    }, 400);
    const finish = () => {
      clearTimeout(timer);
      element.classList.remove('board-touch-dragging'); element.style.transform = originalTransform;
      document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', cancelled);
      document.removeEventListener('touchmove', preventScroll, true); document.removeEventListener('scroll', scroll, true); document.removeEventListener('contextmenu', context, true);
      document.removeEventListener('pointerdown', anotherPointer, true); window.removeEventListener('blur', finish);
      cancel.current = null; if (active) callbacks.current.onEnd();
    };
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      if (!element.isConnected) { finish(); return; }
      if (!active) { if (Math.hypot(next.clientX - x, next.clientY - y) > 8) finish(); return; }
      if (next.cancelable) next.preventDefault();
      element.style.transform = `translate(${next.clientX - x}px, ${next.clientY - y}px)`;
      callbacks.current.onTarget(hit(next.clientX, next.clientY)?.sectionId ?? null);
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      const destination = active ? hit(next.clientX, next.clientY) : null;
      finish(); if (destination) callbacks.current.onDrop(drag, destination);
    };
    const cancelled = (next: PointerEvent) => { if (next.pointerId === pointerId) finish(); };
    const anotherPointer = (next: PointerEvent) => { if (next.pointerId !== pointerId) finish(); };
    const scroll = () => { if (!active) finish(); };
    // React delegates touchmove passively. A non-passive listener prevents native pan from cancelling an active hold.
    const preventScroll = (next: TouchEvent) => { if (active && next.cancelable) next.preventDefault(); };
    const context = (next: Event) => { if (element.contains(next.target as Node)) next.preventDefault(); };
    cancel.current = finish;
    document.addEventListener('pointermove', move, { passive: false }); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', cancelled);
    document.addEventListener('touchmove', preventScroll, { passive: false, capture: true }); document.addEventListener('scroll', scroll, true); document.addEventListener('contextmenu', context, true);
    document.addEventListener('pointerdown', anotherPointer, true); window.addEventListener('blur', finish);
  };
}
