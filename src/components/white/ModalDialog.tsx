import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

type Props = {
  open: boolean;
  onClose: () => void;
  onCancel?: () => void;
  className?: string;
  mode?: string;
  labelledBy?: string;
  initialFocus?: string;
  children: ReactNode;
};

/** Native modal <dialog> wrapper: showModal gives top-layer focus trapping and Escape handling. */
export function ModalDialog({
  open,
  onClose,
  onCancel,
  className = "",
  mode,
  labelledBy,
  initialFocus,
  children,
}: Props) {
  const ref = useRef<HTMLDialogElement | null>(null);

  const resolveTarget = (dialog: HTMLDialogElement) =>
    (initialFocus ? dialog.querySelector<HTMLElement>(initialFocus) : null) ||
    dialog.querySelector<HTMLElement>("[data-autofocus]") ||
    dialog.querySelector<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute("open", "");
      }
      // WKWebView may not run the async focus retry reliably for background windows;
      // focus the intended initial control synchronously right after showModal().
      resolveTarget(dialog)?.focus({ preventScroll: true });
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, initialFocus]);

  useEffect(() => {
    if (!open) return;
    const dialog = ref.current;
    if (!dialog) return;
    let cancelled = false;
    let targetFocused = false;
    const focusTarget = () => {
      if (cancelled) return;
      const current = ref.current;
      if (!current || !current.open) return;
      if (targetFocused && current.contains(document.activeElement)) return;
      const target = resolveTarget(current);
      if (!target) return;
      target.focus({ preventScroll: true });
      targetFocused = document.activeElement === target;
    };
    const timers = [
      window.setTimeout(focusTarget, 0),
      window.setTimeout(focusTarget, 60),
      window.setTimeout(focusTarget, 180),
      window.setTimeout(focusTarget, 360),
    ];
    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [open, initialFocus]);

  return (
    <dialog
      ref={ref}
      className={className}
      data-mode={mode}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        (onCancel ?? onClose)();
      }}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        const dialog = ref.current;
        if (!dialog) return;
        const rect = dialog.getBoundingClientRect();
        const outside =
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom;
        if (outside) onClose();
      }}
    >
      {open ? children : null}
    </dialog>
  );
}
