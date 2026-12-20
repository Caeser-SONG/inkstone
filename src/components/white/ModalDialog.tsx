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

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute("open", "");
      }
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dialog = ref.current;
    if (!dialog) return;
    const timer = window.setTimeout(() => {
      const target =
        (initialFocus
          ? dialog.querySelector<HTMLElement>(initialFocus)
          : null) ||
        dialog.querySelector<HTMLElement>("[data-autofocus]") ||
        dialog.querySelector<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
      target?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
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
