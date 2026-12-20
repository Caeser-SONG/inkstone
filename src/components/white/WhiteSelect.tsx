import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { WhiteIcon } from "./WhiteIcons";

export type WhiteSelectOption = { value: string; label: string };

type Props = {
  id?: string;
  value: string;
  options: WhiteSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
};

type MenuPosition = { left: number; top: number; width: number; maxHeight: number };

/**
 * Custom pure-white select (combobox + listbox) replacing native <select> so WebKit/Chromium
 * share the same appearance. The menu renders in the surrounding dialog's top layer via portal
 * so overflow containers never clip it.
 */
export function WhiteSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
  className = "",
}: Props) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() => {
    const index = options.findIndex((option) => option.value === value);
    return index >= 0 ? index : 0;
  });
  const [position, setPosition] = useState<MenuPosition>({ left: 0, top: 0, width: 180, maxHeight: 240 });
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const composingRef = useRef(false);
  const listId = useId();
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const selected = options[selectedIndex] ?? { value, label: value };

  const openMenu = (index?: number) => {
    if (disabled || !options.length) return;
    setActiveIndex(index ?? selectedIndex);
    setOpen(true);
  };

  const closeMenu = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) {
      window.setTimeout(() => triggerRef.current?.focus({ preventScroll: true }), 0);
    }
  };

  const selectOption = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    closeMenu(true);
  };

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const triggerRect = trigger.getBoundingClientRect();
    const dialog = trigger.closest("dialog");
    const width = Math.max(triggerRect.width, 160);
    const estimatedHeight = Math.min(300, options.length * 36 + 12);
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, triggerRect.left));
    let top = triggerRect.bottom + 4;
    if (top + estimatedHeight > window.innerHeight - 8) {
      top = Math.max(8, triggerRect.top - estimatedHeight - 4);
    }
    const maxHeight = Math.max(120, Math.min(300, window.innerHeight - top - 8));
    if (dialog) {
      const dialogRect = dialog.getBoundingClientRect();
      const style = getComputedStyle(dialog);
      const hasTransform =
        style.transform !== "none" ||
        style.translate !== "none" ||
        style.perspective !== "none";
      if (hasTransform) {
        const dx = dialogRect.left + (dialog.clientLeft || 0);
        const dy = dialogRect.top + (dialog.clientTop || 0);
        setPosition({ left: left - dx, top: top - dy, width, maxHeight });
        return;
      }
    }
    setPosition({ left, top, width, maxHeight });
  };

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const dialog = trigger?.closest("dialog") ?? trigger?.closest(".white-app");
    setPortalTarget(dialog instanceof HTMLElement ? dialog : document.body);
    updatePosition();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      closeMenu(false);
    };
    const onReflow = () => updatePosition();
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, portalTarget]);

  useEffect(() => {
    if (!open) return;
    const index = options.findIndex((option) => option.value === value);
    setActiveIndex(index >= 0 ? index : 0);
  }, [value, options, open]);

  useEffect(() => {
    if (!open) return;
    const active = document.getElementById(`${listId}-option-${activeIndex}`);
    active?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, listId]);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      if (["Enter", " ", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
      }
      return;
    }
    if (disabled) return;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " ", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const index =
          event.key === "ArrowUp" || event.key === "End"
            ? options.length - 1
            : event.key === "ArrowDown" || event.key === "Home"
              ? selectedIndex
              : selectedIndex;
        openMenu(index);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => Math.min(options.length - 1, current + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => Math.max(0, current - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(options.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectOption(activeIndex);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  };

  const optionId = (index: number) => `${listId}-option-${index}`;

  const menu =
    open && portalTarget
      ? createPortal(
          <div
            ref={menuRef}
            className="white-select-menu"
            id={listId}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: "fixed",
              left: `${position.left}px`,
              top: `${position.top}px`,
              width: `${position.width}px`,
              maxHeight: `${position.maxHeight}px`,
            }}
          >
            {options.map((option, index) => {
              const isSelected = option.value === value;
              const isActive = index === activeIndex;
              return (
                <div
                  key={option.value}
                  id={optionId(index)}
                  className={`white-select-option ${isSelected ? "selected" : ""} ${isActive ? "active" : ""}`}
                  role="option"
                  aria-selected={isSelected}
                  data-value={option.value}
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => selectOption(index)}
                >
                  <span>{option.label}</span>
                  {isSelected && <WhiteIcon name="check" size={14} className="white-select-check" />}
                </div>
              );
            })}
          </div>,
          portalTarget,
        )
      : null;

  return (
    <div className={`white-select ${className}`} ref={containerRef}>
      <button
        type="button"
        id={id}
        ref={triggerRef}
        className="white-select-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        aria-activedescendant={open ? optionId(activeIndex) : undefined}
        data-value={value}
        disabled={disabled}
        onClick={() => {
          if (open) closeMenu(true);
          else openMenu();
        }}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
        }}
        onKeyDown={handleKeyDown}
      >
        <span className="white-select-label">{selected.label}</span>
        <WhiteIcon name="down" size={14} className="white-select-chevron" />
      </button>
      {menu}
    </div>
  );
}
