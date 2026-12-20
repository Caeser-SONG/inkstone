import { useEffect, useRef, type RefObject } from "react";
import { WhiteIcon, type WhiteIconName } from "./WhiteIcons";

export type MoreAction =
  | "new-work"
  | "export"
  | "import"
  | "versions"
  | "sessions"
  | "characters"
  | "storylines"
  | "typography"
  | "settings";

type Props = {
  open: boolean;
  quiet: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
  onSelect: (action: MoreAction) => void;
  onFocusHoldChange: (held: boolean) => void;
};

const groups: { label: string; items: { action: MoreAction; icon: WhiteIconName; text: string; kbd: string; ux: string }[] }[] = [
  {
    label: "作品",
    items: [
      { action: "export", icon: "download", text: "导出 Markdown…", kbd: "⌘⇧X", ux: "menu-export" },
      { action: "import", icon: "upload", text: "导入作品…", kbd: "⌘⇧O", ux: "menu-import" },
      { action: "new-work", icon: "add", text: "新建作品…", kbd: "", ux: "menu-new-work" },
    ],
  },
  {
    label: "工作台",
    items: [
      { action: "versions", icon: "history", text: "版本历史", kbd: "⌘⇧H", ux: "menu-versions" },
      { action: "sessions", icon: "chart", text: "码字会话", kbd: "⌘⇧T", ux: "menu-sessions" },
      { action: "characters", icon: "people", text: "人物", kbd: "⌘⇧C", ux: "menu-characters" },
      { action: "storylines", icon: "route", text: "故事线", kbd: "⌘⇧L", ux: "menu-storylines" },
      { action: "typography", icon: "paragraph", text: "排版…", kbd: "⌘⇧P", ux: "menu-typography" },
    ],
  },
  {
    label: "设置",
    items: [{ action: "settings", icon: "gear", text: "设置…", kbd: "⌘,", ux: "menu-settings" }],
  },
];

export function MoreMenu({ open, quiet, buttonRef, onToggle, onSelect, onFocusHoldChange }: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>(".menu-item")?.focus({ preventScroll: true });
  }, [open]);

  const items = () =>
    Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>(".menu-item") ?? []);

  return (
    <div
      className={`more-wrap ${quiet ? "is-quiet" : ""}`}
      id="more-wrap"
      ref={wrapRef}
      onFocusCapture={() => onFocusHoldChange(true)}
      onBlurCapture={(event) => {
        if (!wrapRef.current?.contains(event.relatedTarget as Node | null)) {
          onFocusHoldChange(false);
        }
      }}
    >
      <button
        className="more-btn"
        id="more-btn"
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="more-menu"
        aria-keyshortcuts="Meta+/"
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
      >
        <WhiteIcon name="more" size={17} />
        <span>更多</span>
      </button>
      <div
        className="more-menu"
        id="more-menu"
        role="menu"
        aria-label="更多操作"
        ref={menuRef}
        hidden={!open}
        onKeyDown={(event) => {
          const list = items();
          const index = list.indexOf(document.activeElement as HTMLButtonElement);
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            list[(index + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus({
              preventScroll: true,
            });
          } else if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            (event.key === "Home" ? list[0] : list[list.length - 1])?.focus({ preventScroll: true });
          } else if (event.key === "Tab") {
            event.preventDefault();
            list[(index + (event.shiftKey ? -1 : 1) + list.length) % list.length]?.focus({
              preventScroll: true,
            });
          }
        }}
      >
        {groups.map((group, groupIndex) => (
          <div key={group.label}>
            {groupIndex > 0 && <div className="menu-sep" role="separator" />}
            <div className="menu-group-label" role="presentation">
              {group.label}
            </div>
            {group.items.map((item) => (
              <button
                className="menu-item"
                type="button"
                role="menuitem"
                key={item.action}
                data-ux={item.ux}
                onClick={() => onSelect(item.action)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect(item.action);
                  }
                }}
              >
                <WhiteIcon name={item.icon} size={16} />
                <span>{item.text}</span>
                {item.kbd && <span className="kbd">{item.kbd}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
