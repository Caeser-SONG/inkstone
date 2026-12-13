import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { Icon } from "@phosphor-icons/react";

export type MenuAnchor = { x: number; y: number; trigger: HTMLButtonElement };
type MenuAction = { label: string; icon: Icon; run: () => void; destructive?: boolean };

export function ContextMenu({ anchor, label, actions, onClose }: {
  anchor: MenuAnchor;
  label: string;
  actions: MenuAction[];
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const inset = 8;
    const bounds = element.getBoundingClientRect();
    element.style.left = `${Math.max(inset, Math.min(anchor.x, window.innerWidth - bounds.width - inset))}px`;
    element.style.top = `${Math.max(inset, Math.min(anchor.y, window.innerHeight - bounds.height - inset))}px`;
    element.querySelector("button")?.focus();
  }, [anchor]);

  useEffect(() => {
    const dismissOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || menu.current?.contains(event.target)) return;
      if (event.button === 0 && anchor.trigger.hasAttribute("data-menu-toggle") && anchor.trigger.contains(event.target)) return;
      onClose();
    };
    const dismissOnScroll = (event: Event) => {
      if (!(event.target instanceof Node && menu.current?.contains(event.target))) onClose();
    };
    window.addEventListener("pointerdown", dismissOutside);
    window.addEventListener("scroll", dismissOnScroll, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", dismissOutside);
      window.removeEventListener("scroll", dismissOnScroll, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [anchor.trigger, onClose]);

  function returnFocus() {
    anchor.trigger.focus({ preventScroll: true });
    onClose();
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      returnFocus();
      return;
    }
    const items = Array.from(menu.current?.querySelectorAll("button") ?? []);
    const current = items.findIndex((item) => item === document.activeElement);
    const last = items.length - 1;
    const nextByKey: Record<string, number> = {
      ArrowDown: current === last ? 0 : current + 1,
      ArrowUp: current <= 0 ? last : current - 1,
      Home: 0,
      End: last,
    };
    const next = items[nextByKey[event.key]];
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  return createPortal(
    <div className="context-menu" ref={menu} role="menu" aria-label={label}
      onKeyDown={handleKey} onContextMenu={(event) => event.preventDefault()}>
      <div className="context-menu-title" aria-hidden="true">{label}</div>
      {actions.map(({ label: actionLabel, icon: Icon, run, destructive }) => (
        <button type="button" key={actionLabel} role="menuitem" tabIndex={-1} className={destructive ? "context-menu-danger" : undefined} onClick={() => {
          returnFocus();
          run();
        }}>
          <Icon size={16} aria-hidden="true" />
          {actionLabel}
        </button>
      ))}
    </div>,
    document.body,
  );
}
