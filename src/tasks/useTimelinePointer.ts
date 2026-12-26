import { useEffect, useEffectEvent, useRef, type PointerEvent as Press } from "react";

// On WebKit a button can retarget the release to its child, and capture can
// disappear when a preview replaces a button. Observe one pointer at window
// level for the whole gesture, using capture only to help outside the track.
export function useTimelinePointer(
  move: (event: MouseEvent, finish: boolean) => void,
  cancel: () => void,
) {
  const active = useRef<{ element: HTMLElement; id: number; mouse: boolean; primaryReported: boolean } | null>(null);
  function release() {
    const gesture = active.current;
    active.current = null;
    try {
      if (gesture?.element.hasPointerCapture?.(gesture.id))
        gesture.element.releasePointerCapture(gesture.id);
    } catch { /* WebKit may already have released this pointer. */ }
  }
  const observe = useEffectEvent((event: MouseEvent, finish: boolean) => {
    const gesture = active.current;
    if (!gesture) return;
    if ("pointerId" in event ? gesture.id !== event.pointerId : !gesture.mouse) return;
    if (finish && gesture.mouse && event.button !== 0) return;
    // WKWebView can report buttons=0 from pointerdown through pointerup on
    // macOS. A zero mask means a lost release only if we saw the press bit.
    if (!gesture.element.isConnected || (!finish && gesture.mouse && gesture.primaryReported && !(event.buttons & 1))) {
      cancel();
      return;
    }
    if (finish) release();
    move(event, finish);
  });
  const stop = useEffectEvent(() => cancel());
  useEffect(() => {
    const update = (event: PointerEvent) => observe(event, false);
    const finish = (event: MouseEvent) => observe(event, true);
    const interrupted = (event: PointerEvent) => {
      if (active.current?.id === event.pointerId) stop();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") stop();
    };
    const hidden = () => { if (document.hidden) stop(); };
    window.addEventListener("pointermove", update, true);
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("mouseup", finish, true);
    window.addEventListener("pointercancel", interrupted, true);
    window.addEventListener("pointerdown", interrupted, true);
    window.addEventListener("blur", stop);
    window.addEventListener("keydown", escape, true);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      release();
      window.removeEventListener("pointermove", update, true);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("mouseup", finish, true);
      window.removeEventListener("pointercancel", interrupted, true);
      window.removeEventListener("pointerdown", interrupted, true);
      window.removeEventListener("blur", stop);
      window.removeEventListener("keydown", escape, true);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);
  function start(e: Press<HTMLElement>) {
    // Suppress native text selection and the browser's button drag.
    e.preventDefault();
    const element = e.currentTarget;
    active.current = { element, id: e.pointerId, mouse: e.pointerType === "mouse", primaryReported: !!(e.buttons & 1) };
    try { element.setPointerCapture?.(e.pointerId); }
    catch { /* The window listeners still own the pointer. */ }
  }
  return { start, release };
}
