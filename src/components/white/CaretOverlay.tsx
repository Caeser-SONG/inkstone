import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

export type CaretRect = {
  x: number;
  y: number;
  lineHeight: number;
  fontSize: number;
};

/** Mirror-measure the caret position for a collapsed selection inside the body textarea. */
export function measureCaret(textarea: HTMLTextAreaElement, offset: number): CaretRect {
  if (!textarea.isConnected) throw new Error("editor is not connected");
  const style = window.getComputedStyle(textarea);
  const fontSize = parseFloat(style.fontSize);
  const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.2;
  if (!Number.isFinite(fontSize) || !Number.isFinite(lineHeight)) throw new Error("invalid editor metrics");
  const mirror = document.createElement("div");
  const marker = document.createElement("span");
  Object.assign(mirror.style, {
    position: "fixed",
    left: "0",
    top: "0",
    visibility: "hidden",
    pointerEvents: "none",
    width: `${textarea.clientWidth}px`,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    wordBreak: "normal",
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    tabSize: style.tabSize,
    padding: "0",
    border: "0",
    boxSizing: "border-box",
  });
  Object.assign(marker.style, {
    display: "inline-block",
    width: "0",
    height: `${lineHeight}px`,
    verticalAlign: "top",
  });
  const value = textarea.value;
  const safeOffset = Math.max(0, Math.min(value.length, offset));
  mirror.append(
    document.createTextNode(value.slice(0, safeOffset)),
    marker,
    document.createTextNode(value.slice(safeOffset)),
  );
  document.body.append(mirror);
  try {
    const markerRect = marker.getBoundingClientRect();
    const editorRect = textarea.getBoundingClientRect();
    const x = editorRect.left + markerRect.left;
    const y = editorRect.top + markerRect.top;
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("caret measurement failed");
    return { x, y, lineHeight, fontSize };
  } finally {
    mirror.remove();
  }
}

/** Measure the caret position for the single-line inline title input. */
export function measureTitleCaret(input: HTMLInputElement, offset: number): CaretRect {
  if (!input.isConnected) throw new Error("title input is not connected");
  const style = window.getComputedStyle(input);
  const fontSize = parseFloat(style.fontSize);
  const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.07;
  if (!Number.isFinite(fontSize) || !Number.isFinite(lineHeight)) throw new Error("invalid title metrics");
  const span = document.createElement("span");
  Object.assign(span.style, {
    position: "fixed",
    left: "0",
    top: "0",
    visibility: "hidden",
    pointerEvents: "none",
    whiteSpace: "pre",
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    letterSpacing: style.letterSpacing,
  });
  const safeOffset = Math.max(0, Math.min(input.value.length, offset));
  span.textContent = input.value.slice(0, safeOffset);
  document.body.append(span);
  try {
    const width = span.getBoundingClientRect().width;
    const rect = input.getBoundingClientRect();
    const x = rect.left - input.scrollLeft + width;
    if (!Number.isFinite(width) || !Number.isFinite(x)) throw new Error("title caret measurement failed");
    return { x, y: rect.top, lineHeight, fontSize };
  } finally {
    span.remove();
  }
}

type Props = {
  editorRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  variant?: "body" | "title";
  active: boolean;
  windowFocused?: boolean;
  composing?: boolean;
  revision?: unknown;
  onAvailabilityChange?: (available: boolean) => void;
};

type CaretMetrics = { left: number; top: number; height: number };

export function CaretOverlay({
  editorRef,
  variant = "body",
  active,
  windowFocused = true,
  composing = false,
  revision,
  onAvailabilityChange,
}: Props) {
  const [metrics, setMetrics] = useState<CaretMetrics | null>(null);
  const [solid, setSolid] = useState(false);
  const solidTimerRef = useRef<number | null>(null);
  const caretRef = useRef<HTMLDivElement | null>(null);
  const visibleRef = useRef(false);

  const markSolid = useCallback(() => {
    setSolid(true);
    if (solidTimerRef.current !== null) window.clearTimeout(solidTimerRef.current);
    solidTimerRef.current = window.setTimeout(() => {
      solidTimerRef.current = null;
      setSolid(false);
    }, 600);
  }, []);

  // Probe measurement support once the element mounts so the native caret can be hidden
  // only when the overlay is actually able to draw; otherwise retain the native accent caret.
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    try {
      if (variant === "body") {
        if (!(el instanceof HTMLTextAreaElement)) return;
        measureCaret(el, el.selectionStart ?? 0);
      } else {
        if (!(el instanceof HTMLInputElement)) return;
        measureTitleCaret(el, el.selectionStart ?? 0);
      }
      onAvailabilityChange?.(true);
    } catch {
      onAvailabilityChange?.(false);
    }
  }, [editorRef, variant, active, onAvailabilityChange]);

  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el) {
      setMetrics(null);
      return;
    }
    const recompute = () => {
      if (!active || !windowFocused || composing || document.activeElement !== el) {
        setMetrics(null);
        return;
      }
      if (el.selectionStart !== el.selectionEnd) {
        setMetrics(null);
        return;
      }
      const offset = el.selectionStart ?? 0;
      try {
        if (variant === "title") {
          if (!(el instanceof HTMLInputElement)) {
            setMetrics(null);
            return;
          }
          const rect = measureTitleCaret(el, offset);
          const height = 1.08 * rect.fontSize;
          setMetrics({ left: rect.x, top: rect.y + (rect.lineHeight - height) / 2, height });
        } else {
          if (!(el instanceof HTMLTextAreaElement)) {
            setMetrics(null);
            return;
          }
          const rect = measureCaret(el, offset);
          const height = 1.2 * rect.fontSize;
          setMetrics({ left: rect.x, top: rect.y + (rect.lineHeight - height) / 2, height });
        }
        onAvailabilityChange?.(true);
      } catch {
        setMetrics(null);
        onAvailabilityChange?.(false);
      }
    };
    const onEdit = () => {
      markSolid();
      recompute();
    };
    const onMove = () => recompute();

    recompute();
    el.addEventListener("input", onEdit);
    el.addEventListener("keydown", onEdit);
    el.addEventListener("keyup", onEdit);
    el.addEventListener("click", onEdit);
    el.addEventListener("focus", onEdit);
    el.addEventListener("select", onMove);
    el.addEventListener("blur", onMove);
    el.addEventListener("compositionstart", onMove);
    el.addEventListener("compositionend", onEdit);
    document.addEventListener("selectionchange", onMove);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(onMove);
      observer.observe(el);
    }
    return () => {
      el.removeEventListener("input", onEdit);
      el.removeEventListener("keydown", onEdit);
      el.removeEventListener("keyup", onEdit);
      el.removeEventListener("click", onEdit);
      el.removeEventListener("focus", onEdit);
      el.removeEventListener("select", onMove);
      el.removeEventListener("blur", onMove);
      el.removeEventListener("compositionstart", onMove);
      el.removeEventListener("compositionend", onEdit);
      document.removeEventListener("selectionchange", onMove);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      observer?.disconnect();
    };
  }, [editorRef, variant, active, windowFocused, composing, revision, markSolid, onAvailabilityChange]);

  useLayoutEffect(() => {
    const caret = caretRef.current;
    if (!caret) return;
    const visible = Boolean(metrics);
    if (visible && !visibleRef.current) {
      caret.style.animation = "none";
      void caret.offsetWidth;
      caret.style.animation = "";
    }
    visibleRef.current = visible;
  }, [metrics]);

  useEffect(
    () => () => {
      if (solidTimerRef.current !== null) window.clearTimeout(solidTimerRef.current);
    },
    [],
  );

  const isTitle = variant === "title";
  return (
    <div
      ref={caretRef}
      id={isTitle ? "title-caret" : "writer-caret"}
      className={`caret${isTitle ? " title-caret" : ""}${solid ? " is-solid" : ""}`}
      aria-hidden="true"
      hidden={!metrics}
      style={
        metrics
          ? { left: `${metrics.left}px`, top: `${metrics.top}px`, height: `${metrics.height}px` }
          : undefined
      }
    />
  );
}
