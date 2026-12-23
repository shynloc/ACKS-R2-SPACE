import { useEffect, useRef, type PointerEvent, type MouseEvent } from "react";

// Keep pointer motion out of React renders. Actual buttons/links retain tab focus,
// keyboard activation and normal clicks. Only a horizontal drag captures input.
export function useLens() {
  const gesture = useRef<{ id: number; start: number; drag: boolean } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const suppress = useRef(false);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  function track(e: PointerEvent<HTMLElement>) {
    const el = e.currentTarget;
    const bounds = el.getBoundingClientRect();
    const count = el.children.length - 1;
    const size = (bounds.width - 8) / count;
    const index = Math.min(count - 1, Math.max(0, (e.clientX - bounds.left - 4) / size - 0.5));
    el.style.setProperty("--travel", String(index));
    return Math.round(index);
  }
  function settle(el: HTMLElement) {
    gesture.current = null;
    delete el.dataset.dragging;
    el.style.removeProperty("--travel");
    timer.current = window.setTimeout(() => delete el.dataset.moving, 260);
  }
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const el = e.currentTarget;
      if (el.clientWidth < el.clientHeight) return;
      suppress.current = false;
      clearTimeout(timer.current);
      gesture.current = { id: e.pointerId, start: e.clientX, drag: false };
      if (
        !window.matchMedia("(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce)").matches
      )
        el.dataset.moving = "";
      const to = track(e);
      el.style.setProperty("--travel", String(to));
      // Capture on the pressed child so a simple tap still reaches its native link.
      ((e.target as Element).closest("button,a") ?? el).setPointerCapture(e.pointerId);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const g = gesture.current;
      if (!g || g.id !== e.pointerId) return;
      if (!g.drag && Math.abs(e.clientX - g.start) < 5) return;
      g.drag = true;
      e.currentTarget.dataset.dragging = "";
      track(e);
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const g = gesture.current;
      if (!g || g.id !== e.pointerId) return;
      const el = e.currentTarget;
      const index = track(e);
      settle(el);
      if (g.drag) {
        suppress.current = true;
        el.querySelectorAll<HTMLElement>(":scope > button,:scope > a")[index]?.click();
      }
    },
    onClickCapture(e: MouseEvent<HTMLElement>) {
      if (suppress.current && e.detail > 0) {
        e.preventDefault();
        e.stopPropagation();
        suppress.current = false;
      }
    },
    onLostPointerCapture(e: PointerEvent<HTMLElement>) {
      if (gesture.current?.id === e.pointerId) settle(e.currentTarget);
    },
    onPointerCancel(e: PointerEvent<HTMLElement>) {
      if (gesture.current?.id === e.pointerId) settle(e.currentTarget);
    },
  };
}
