import { useLayoutEffect, type RefObject } from "react";

export function useWritingScroll(viewportRef: RefObject<HTMLDivElement | null>, chapterId: number) {
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let previousTime = 0;
    let position = 0;
    let target = 0;

    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      previousTime = 0;
    };

    const maxScroll = () => Math.max(0, viewport.scrollHeight - viewport.clientHeight);

    const advance = (now: number) => {
      target = Math.min(target, maxScroll());
      const elapsed = previousTime ? now - previousTime : 16;
      previousTime = now;
      position += (target - position) * (1 - Math.exp(-elapsed / 48));
      if (Math.abs(target - position) < 1) {
        viewport.scrollTop = target;
        stop();
        return;
      }
      viewport.scrollTop = position;
      frame = requestAnimationFrame(advance);
    };

    const onWheel = (event: WheelEvent) => {
      const { deltaMode, deltaX, deltaY } = event;
      // Fractional pixel deltas already carry fine-grained trackpad motion.
      if (event.defaultPrevented || !event.cancelable || reducedMotion.matches ||
          event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(deltaX) >= Math.abs(deltaY) ||
          (deltaMode === 0 && !Number.isInteger(deltaY))) {
        stop();
        return;
      }

      const scale = deltaMode === 1 ? 18 : deltaMode === 2 ? viewport.clientHeight : 1;
      const distance = deltaY * scale;
      const current = viewport.scrollTop;
      const start = frame && Math.sign(target - current) === Math.sign(distance) ? target : current;
      const next = Math.max(0, Math.min(maxScroll(), start + distance));
      if (!frame && next === current) return;

      event.preventDefault();
      target = next;
      if (!frame) {
        position = current;
        frame = requestAnimationFrame(advance);
      }
    };

    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("pointerdown", stop);
    viewport.addEventListener("keydown", stop);
    reducedMotion.addEventListener("change", stop);
    return () => {
      stop();
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("pointerdown", stop);
      viewport.removeEventListener("keydown", stop);
      reducedMotion.removeEventListener("change", stop);
    };
  }, [viewportRef, chapterId]);
}
