/**
 * 墨舟 · 纯白版第四轮 · 示例组件代码（非生产代码，未接入 src/）
 *
 * 用途：给工程师对照实现第四轮设计——右上主操作胶囊（方案 A）、新建作品浮层、纸页容器、
 *       ＋ 新章胶囊、自绘光标、Aa 排版浮层（滑块 + 横向滚动选择器）。
 * 对应设计说明：docs/white-ui-round4.md 第 3 / 4 / 5 / 6 / 7 节；可交互原型：design/round4.html。
 * 对应样式：design/round4-components.css（只含新增 / 修改类，沿用 src/white.css 的纯白 token）。
 *
 * 说明：
 *  - 仅从 react 导入；WhiteIcon 在文件内按 WhiteIcons.tsx 的同一套路径内联了一份最小子集，
 *    工程接入时请改为 `import { WhiteIcon } from "./components/white/WhiteIcons"`。
 *  - 工程接入时替换为真实状态 / store：
 *      · 作品列表、当前作品、新建作品校验与切换、toast 仍由 App.tsx 管理（见 NewWorkPopover.onCreate / onClose）；
 *      · 排版设置按作品持久化沿用 `inkstone.project.<id>.typography` 与 services/typography.ts 的默认值 / 范围；
 *      · 新建章节（＋新章 / ⌘⇧N）、撤销、焦点与滚动位置沿用 App.tsx 的 createNewChapter；
 *      · 自绘光标尺寸 / 闪烁规则与原型一致，接入时把 CaretOverlay 放进 .sheet 内绝对定位或保持 fixed 覆盖层。
 *  - 所有组件都是真实可读的 React + TypeScript 函数组件，不是伪代码；未接入项目构建。
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

/* ============================================================
 * 0. 最小内联 WhiteIcon（工程接入时替换为 ./WhiteIcons）
 * ============================================================ */
const ICON_PATHS = {
  add: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  search: '<circle cx="10.8" cy="10.8" r="5.8"/><path d="m15 15 4 4"/>',
  note: '<path d="M6 5.5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-6l-4 3v-3H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z"/><path d="M8 10h8m-8 3h5"/>',
  focus: '<path d="M9 4H6a2 2 0 0 0-2 2v3m11-5h3a2 2 0 0 1 2 2v3m0 6v3a2 2 0 0 1-2 2h-3m-6 0H6a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="12" r="2"/>',
  unfocus: '<path d="M4 9h3a2 2 0 0 0 2-2V4m6 0v3a2 2 0 0 0 2 2h3m0 6h-3a2 2 0 0 0-2 2v3m-6 0v-3a2 2 0 0 0-2-2H4"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
  upload: '<path d="M12 16V5m0 0 4 4m-4-4-4 4M5 19h14"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5m0 3.2h.01"/>',
} as const;

export type WhiteIconName = keyof typeof ICON_PATHS;

/** 工程接入时替换为 `src/components/white/WhiteIcons.tsx` 的 WhiteIcon。 */
export function WhiteIcon({
  name,
  size = 19,
  className,
  style,
}: {
  name: WhiteIconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={`i${className ? ` ${className}` : ""}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ width: size, height: size, ...style }}
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
    />
  );
}

/* ============================================================
 * 1. 排版类型与常量（与 src/services/typography.ts 保持一致）
 * ============================================================ */
export type TypographyFont = "system" | "songti" | "heiti" | "kaiti";
export type TypographyLineHeight = "compact" | "body" | "relaxed";

export type TypographySettings = {
  /** 每行约容纳的全角中文字符数（30–80） */
  charsPerLine: number;
  /** 正文字号（15–20） */
  fontSize: number;
  lineHeight: TypographyLineHeight;
  fontFamily: TypographyFont;
};

export const DEFAULT_TYPOGRAPHY: TypographySettings = {
  charsPerLine: 38,
  fontSize: 18,
  lineHeight: "body",
  fontFamily: "system",
};

export const CHARS_PER_LINE_MIN = 30;
export const CHARS_PER_LINE_MAX = 80;
export const FONT_SIZE_MIN = 15;
export const FONT_SIZE_MAX = 20;
export const BODY_LETTER_SPACING_EM = 0.017;

export const FONT_OPTIONS: { value: TypographyFont; label: string; stack: string }[] = [
  { value: "system", label: "系统", stack: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif' },
  { value: "songti", label: "宋体", stack: '"Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", serif' },
  { value: "heiti", label: "黑体", stack: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif' },
  { value: "kaiti", label: "楷体", stack: '"Kaiti SC", "STKaiti", "KaiTi", "KaiTi_GB2312", serif' },
];

export const LINE_HEIGHT_OPTIONS: {
  value: TypographyLineHeight;
  label: string;
  note: string;
  lineHeight: number;
}[] = [
  { value: "compact", label: "紧凑", note: "1.60", lineHeight: 1.6 },
  { value: "body", label: "正文", note: "1.84", lineHeight: 1.84 },
  { value: "relaxed", label: "舒展", note: "2.05", lineHeight: 2.05 },
];

/** 正文列宽：N × fontSize × (1 + 0.017)，向上取整（同 src/services/typography.ts）。 */
export function computeManuscriptWidth(typography: TypographySettings): number {
  return Math.ceil(typography.charsPerLine * typography.fontSize * (1 + BODY_LETTER_SPACING_EM));
}

/** 写到 .white-app 上的 CSS 变量（工程接入时直接复用 typographyCssVars）。 */
export function typographyCssVars(typography: TypographySettings): CSSProperties {
  const lineHeight = LINE_HEIGHT_OPTIONS.find((option) => option.value === typography.lineHeight)?.lineHeight ?? 1.84;
  const fontStack = FONT_OPTIONS.find((option) => option.value === typography.fontFamily)?.stack ?? FONT_OPTIONS[0].stack;
  return {
    "--manuscript-width": `${computeManuscriptWidth(typography)}px`,
    "--body-font-size": `${typography.fontSize}px`,
    "--body-line-height": `${lineHeight}`,
    "--body-font-family": fontStack,
    "--body-letter-spacing": `${BODY_LETTER_SPACING_EM}em`,
  } as CSSProperties;
}

/* ============================================================
 * 2. TopActionCapsule —— 右上主操作胶囊（方案 A）
 *    「＋ 新建作品」带文字主段 ｜ 1px×20px 分隔线 ｜ 搜索 ｜ 批注 ｜ 专注
 * ============================================================ */
export type TopActionCapsuleProps = {
  /** 未处理批注计数；> 0 时显示蓝色徽标 */
  noteCount?: number;
  newWorkOpen?: boolean;
  searchOpen?: boolean;
  notesOpen?: boolean;
  focusMode?: boolean;
  newWorkButtonRef?: RefObject<HTMLButtonElement | null>;
  onNewWork: () => void;
  onSearch: () => void;
  onNotes: () => void;
  onToggleFocus: () => void;
  className?: string;
};

export function TopActionCapsule({
  noteCount = 0,
  newWorkOpen = false,
  searchOpen = false,
  notesOpen = false,
  focusMode = false,
  newWorkButtonRef,
  onNewWork,
  onSearch,
  onNotes,
  onToggleFocus,
  className = "",
}: TopActionCapsuleProps) {
  return (
    <div className={`tools glass main-capsule${className ? ` ${className}` : ""}`} role="group" aria-label="写作工具">
      <button
        ref={newWorkButtonRef}
        id="new-work-seg"
        className="new-work-seg"
        type="button"
        aria-label="新建作品"
        aria-haspopup="dialog"
        aria-expanded={newWorkOpen}
        aria-controls="new-work-popover"
        aria-keyshortcuts="Meta+Alt+N"
        title="新建作品 · ⌘⌥N"
        onClick={onNewWork}
      >
        <WhiteIcon name="add" size={14} />
        <span className="new-work-label">新建作品</span>
      </button>
      <span className="tools-sep" aria-hidden="true" />
      <button
        className="tool"
        type="button"
        data-action="search"
        aria-label="搜索全文"
        aria-expanded={searchOpen}
        title="搜索全文 · ⌘F"
        onClick={onSearch}
      >
        <WhiteIcon name="search" />
      </button>
      <button
        className="tool"
        type="button"
        data-action="notes"
        aria-label={`本章批注${noteCount > 0 ? `，${noteCount} 条` : ""}`}
        aria-expanded={notesOpen}
        title="本章批注"
        onClick={onNotes}
      >
        <WhiteIcon name="note" />
        {noteCount > 0 ? (
          <span className="badge" id="note-count">
            {noteCount}
          </span>
        ) : null}
      </button>
      <button
        className="tool"
        type="button"
        data-action="focus"
        aria-label={focusMode ? "退出专注" : "专注"}
        aria-pressed={focusMode}
        aria-keyshortcuts="Meta+Shift+E"
        title={`${focusMode ? "退出专注" : "专注"} · ⌘⇧E`}
        onClick={onToggleFocus}
      >
        <WhiteIcon name={focusMode ? "unfocus" : "focus"} />
      </button>
    </div>
  );
}

/* ============================================================
 * 3. NewWorkPopover —— 324px 锚定浮层（不跳页、不遮罩）
 * ============================================================ */
export type NewWorkResult = { ok: boolean; error?: string } | void;

export type NewWorkPopoverProps = {
  open: boolean;
  /** 锚定元素：方案 A 传「＋ 新建作品」所在胶囊（右对齐）；方案 B 传独立胶囊（左对齐） */
  anchorRef: RefObject<HTMLElement | null>;
  /** 方案 A 默认 right（右对齐胶囊右缘）；方案 B 用 left */
  align?: "right" | "left";
  /** 现有作品名，用于重名校验 */
  existingTitles: string[];
  /** 工程接入时替换为 App.tsx 的 createBlankProject + 切换作品 + 聚焦正文 + toast */
  onCreate: (title: string) => NewWorkResult;
  /** 「从文件导入…」：关闭浮层并打开作品面板定位导入区 */
  onImport: () => void;
  /** restoreFocus=true 时组件会把焦点还给 anchorRef；创建成功时由父级聚焦正文，传 false */
  onClose: (options?: { restoreFocus?: boolean }) => void;
  className?: string;
};

export function NewWorkPopover({
  open,
  anchorRef,
  align = "right",
  existingTitles,
  onCreate,
  onImport,
  onClose,
  className = "",
}: NewWorkPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const errorId = "nw-error";

  const place = useCallback(() => {
    const pop = popoverRef.current;
    const anchor = anchorRef.current;
    if (!pop || !anchor) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popW = pop.offsetWidth || 324;
    const popH = pop.offsetHeight || 240;
    const rect = anchor.getBoundingClientRect();
    let left = align === "right" ? rect.right - popW : rect.left;
    left = Math.max(12, Math.min(vw - popW - 12, left));
    let top = Math.round(rect.bottom + 10);
    if (top + popH > vh - 12) top = Math.max(12, Math.round(rect.top - 10 - popH));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${top}px`;
    pop.dataset.align = align;
  }, [anchorRef, align]);

  const requestClose = useCallback(
    (restoreFocus: boolean) => {
      onClose({ restoreFocus });
      if (restoreFocus) anchorRef.current?.focus({ preventScroll: true });
    },
    [anchorRef, onClose],
  );

  // 打开：清空状态、自动聚焦作品名、定位
  useLayoutEffect(() => {
    if (!open) return;
    setTitle("");
    setError("");
    place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    const onResize = () => place();
    window.addEventListener("resize", onResize);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, [open, place]);

  // Esc / 点外关闭；点空白画布时阻止抢焦点并把焦点还给锚点，点正文等可聚焦元素则不抢焦点
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        requestClose(true);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (popoverRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      const focusable = target.closest("textarea, input, button, a, select, [tabindex]");
      if (!focusable) event.preventDefault();
      requestClose(!focusable);
    };
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, anchorRef, requestClose]);

  if (!open) return null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError("请填写作品名。");
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    if (trimmed.length > 30) {
      setError("作品名最多 30 个字。");
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    if (existingTitles.includes(trimmed)) {
      setError("已有同名作品，请换一个名字。");
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    const result = onCreate(trimmed);
    if (result && !result.ok) {
      setError(result.error ?? "创建失败，请重试。");
      inputRef.current?.focus({ preventScroll: true });
      return;
    }
    // 创建成功后：父级立即切换作品并聚焦正文；这里不再把焦点还给锚点
    onClose({ restoreFocus: false });
  };

  return (
    <div
      ref={popoverRef}
      id="new-work-popover"
      className={`new-work-popover${className ? ` ${className}` : ""}`}
      role="dialog"
      aria-modal="false"
      aria-labelledby="nw-title"
    >
      <div className="nw-head">
        <h2 id="nw-title">新建作品</h2>
        <button className="nw-close" type="button" aria-label="关闭新建作品" onClick={() => requestClose(true)}>
          <WhiteIcon name="close" size={12} />
        </button>
      </div>
      <form className="nw-form" noValidate onSubmit={handleSubmit}>
        <label className="nw-label" htmlFor="nw-input">
          作品名
        </label>
        <div className={`nw-field${error ? " has-error" : ""}`}>
          <input
            ref={inputRef}
            id="nw-input"
            className="nw-input"
            type="text"
            maxLength={30}
            placeholder="给新作品起个名字"
            autoComplete="off"
            spellCheck={false}
            value={title}
            aria-invalid={error ? "true" : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setTitle(event.target.value);
              if (error) setError("");
            }}
          />
        </div>
        {error ? (
          <p className="nw-error" id={errorId} role="alert">
            <WhiteIcon name="alert" size={13} />
            <span>{error}</span>
          </p>
        ) : null}
        <div className="nw-actions">
          <button className="btn-primary nw-submit" type="submit">
            <WhiteIcon name="add" size={14} />
            <span>创建并开始写作</span>
          </button>
        </div>
        <button className="nw-import" type="button" onClick={onImport}>
          <WhiteIcon name="upload" size={13} />
          <span>从文件导入…</span>
        </button>
        <p className="nw-hint">新作品保存在本机，可随时在左上角切换。</p>
      </form>
    </div>
  );
}

/* ============================================================
 * 4. Sheet —— 白色纸页容器（包裹章节眉题 / 标题 / byline / 正文）
 * ============================================================ */
export type SheetProps = {
  children: ReactNode;
  id?: string;
  className?: string;
  "aria-label"?: string;
};

export function Sheet({ children, id = "sheet", className = "", "aria-label": ariaLabel }: SheetProps) {
  return (
    <div className={`sheet${className ? ` ${className}` : ""}`} id={id} aria-label={ariaLabel}>
      {children}
    </div>
  );
}

/* ============================================================
 * 5. NewChapterPill —— 「＋ 新章」胶囊 + 1px×16px 分隔线
 *    放在 .track 圆点序列之后；新建 / 撤销逻辑由父级 onCreate 负责
 * ============================================================ */
export type NewChapterPillProps = {
  onCreate: () => void;
  /** 当前作品章节总数，用于 title 提示「接在第 N 章之后」 */
  chapterCount: number;
  className?: string;
};

export function NewChapterPill({ onCreate, chapterCount, className = "" }: NewChapterPillProps) {
  return (
    <>
      <span className="add-chapter-sep" aria-hidden="true" />
      <button
        className={`add-chapter-pill${className ? ` ${className}` : ""}`}
        type="button"
        aria-label="新建下一章"
        title={`新建下一章（接在第 ${chapterCount} 章之后）· ⌘⇧N`}
        onClick={onCreate}
      >
        <WhiteIcon name="add" size={13} />
        <span className="add-chapter-label">新章</span>
      </button>
    </>
  );
}

/* ============================================================
 * 6. CaretOverlay —— 自绘文本光标（正文 2px×1.2em；标题 3px×1.08em）
 *    · 镜像测量：measureCaret / measureTitleCaret
 *    · 600ms 常亮（.is-solid）→ 1.06s 周期闪烁（CSS caret-blink）
 *    · 选区非折叠 / 失焦 / 窗口失焦 / 输入法组合期隐藏
 *    · prefers-reduced-motion 由 CSS 兜底为常亮
 * ============================================================ */
export type CaretRect = {
  x: number;
  y: number;
  lineHeight: number;
  fontSize: number;
};

/** 在 textarea 中测量选区折叠处光标所在的视口坐标（镜像 div + 零宽标记，误差 < 0.5px）。 */
export function measureCaret(textarea: HTMLTextAreaElement, offset: number): CaretRect {
  const style = window.getComputedStyle(textarea);
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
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
  mirror.append(
    document.createTextNode(value.slice(0, offset)),
    marker,
    document.createTextNode(value.slice(offset)),
  );
  document.body.append(mirror);
  const markerRect = marker.getBoundingClientRect();
  const editorRect = textarea.getBoundingClientRect();
  mirror.remove();
  return {
    x: editorRect.left + markerRect.left,
    y: editorRect.top + markerRect.top,
    lineHeight,
    fontSize: parseFloat(style.fontSize),
  };
}

/** 单行标题输入框的光标坐标（前缀宽度 + 行盒内垂直居中）。 */
export function measureTitleCaret(input: HTMLInputElement, offset: number): CaretRect {
  const style = window.getComputedStyle(input);
  const fontSize = parseFloat(style.fontSize) || 32;
  const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.07;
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
    letterSpacing: style.letterSpacing,
  });
  span.textContent = input.value.slice(0, offset);
  document.body.append(span);
  const width = span.getBoundingClientRect().width;
  span.remove();
  const rect = input.getBoundingClientRect();
  return {
    x: rect.left - input.scrollLeft + width,
    y: rect.top,
    lineHeight,
    fontSize,
  };
}

export type CaretOverlayProps = {
  editorRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  variant?: "body" | "title";
  /** 外部编辑态：正文聚焦 / 标题编辑态 */
  active: boolean;
  windowFocused?: boolean;
  composing?: boolean;
  /** 内容 / 字号 / 行距 / 字体 / 列宽 / 滚动变化时改变的 key，用于触发重算 */
  revision?: unknown;
  className?: string;
};

type CaretMetrics = { left: number; top: number; height: number };

export function CaretOverlay({
  editorRef,
  variant = "body",
  active,
  windowFocused = true,
  composing = false,
  revision,
  className = "",
}: CaretOverlayProps) {
  const [metrics, setMetrics] = useState<CaretMetrics | null>(null);
  const [solid, setSolid] = useState(false);
  const solidTimerRef = useRef<number | null>(null);

  const markSolid = useCallback(() => {
    setSolid(true);
    if (solidTimerRef.current !== null) window.clearTimeout(solidTimerRef.current);
    solidTimerRef.current = window.setTimeout(() => {
      solidTimerRef.current = null;
      setSolid(false);
    }, 600);
  }, []);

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
      if (variant === "title") {
        if (!(el instanceof HTMLInputElement)) {
          setMetrics(null);
          return;
        }
        const rect = measureTitleCaret(el, offset);
        const height = 1.08 * rect.fontSize;
        setMetrics({
          left: rect.x,
          top: rect.y + (rect.lineHeight - height) / 2,
          height,
        });
      } else if (el instanceof HTMLTextAreaElement) {
        const rect = measureCaret(el, offset);
        const height = 1.2 * rect.fontSize;
        setMetrics({
          left: rect.x,
          top: rect.y + (rect.lineHeight - height) / 2,
          height,
        });
      }
    };
    const onEdit = () => {
      markSolid();
      recompute();
    };
    const onMove = () => recompute();

    recompute();
    el.addEventListener("input", onEdit);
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
  }, [editorRef, variant, active, windowFocused, composing, revision, markSolid]);

  useEffect(
    () => () => {
      if (solidTimerRef.current !== null) window.clearTimeout(solidTimerRef.current);
    },
    [],
  );

  if (!metrics) return null;
  return (
    <div
      className={`caret${variant === "title" ? " title-caret" : ""}${solid ? " is-solid" : ""}${className ? ` ${className}` : ""}`}
      aria-hidden="true"
      style={{ left: metrics.left, top: metrics.top, height: metrics.height }}
    />
  );
}

/* ============================================================
 * 7. ScrollPicker —— 横向滚动选择器（行距 3 档 / 字体 4 档）
 *    · 横向 scroll-snap + 隐藏滚动条 + 垂直滚轮转横向
 *    · radiogroup / radio + roving tabindex + ←/→/Home/End + Enter/Space
 * ============================================================ */
export type ScrollPickerOption = {
  value: string;
  label: string;
  note?: string;
  glyph?: string;
  fontStack?: string;
};

export type ScrollPickerProps = {
  /** 无障碍名称（aria-labelledby 未提供时用 aria-label） */
  label: string;
  labelledBy?: string;
  options: ScrollPickerOption[];
  value: string;
  onChange: (value: string) => void;
  variant?: "lineHeight" | "font";
  className?: string;
};

export function ScrollPicker({
  label,
  labelledBy,
  options,
  value,
  onChange,
  variant = "lineHeight",
  className = "",
}: ScrollPickerProps) {
  const pickerRef = useRef<HTMLDivElement | null>(null);

  const ensureVisible = useCallback((item: HTMLElement | null) => {
    const picker = pickerRef.current;
    if (!picker || !item) return;
    const reduceMotion =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior: ScrollBehavior = reduceMotion ? "auto" : "smooth";
    const left = item.offsetLeft - 2;
    const right = item.offsetLeft + item.offsetWidth + 2;
    if (left < picker.scrollLeft) {
      picker.scrollTo({ left, behavior });
    } else if (right > picker.scrollLeft + picker.clientWidth) {
      picker.scrollTo({ left: right - picker.clientWidth, behavior });
    }
  }, []);

  // 垂直滚轮 / 触控板纵向分量转为横向滚动（仅在可横向滚动时）
  useEffect(() => {
    const picker = pickerRef.current;
    if (!picker) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (picker.scrollWidth <= picker.clientWidth + 1) return;
      event.preventDefault();
      picker.scrollLeft += event.deltaY;
    };
    picker.addEventListener("wheel", onWheel, { passive: false });
    return () => picker.removeEventListener("wheel", onWheel);
  }, []);

  const selectAt = (index: number) => {
    const picker = pickerRef.current;
    if (!picker) return;
    const count = options.length;
    const nextIndex = ((index % count) + count) % count;
    const option = options[nextIndex];
    if (!option) return;
    onChange(option.value);
    const items = picker.querySelectorAll<HTMLButtonElement>(".type-pick-item");
    const nextItem = items[nextIndex] ?? null;
    nextItem?.focus({ preventScroll: true });
    ensureVisible(nextItem);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const picker = pickerRef.current;
    if (!picker) return;
    const items = Array.from(picker.querySelectorAll<HTMLButtonElement>(".type-pick-item"));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      selectAt(index + 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      selectAt(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      selectAt(0);
    } else if (event.key === "End") {
      event.preventDefault();
      selectAt(options.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const option = options[index];
      if (option) onChange(option.value);
    }
  };

  return (
    <div
      ref={pickerRef}
      className={`type-pick${className ? ` ${className}` : ""}`}
      role="radiogroup"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      onKeyDown={onKeyDown}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            className={`type-pick-item ${variant === "font" ? "is-font" : "is-lh"}`}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-value={option.value}
            onClick={(event) => {
              onChange(option.value);
              ensureVisible(event.currentTarget);
            }}
          >
            {variant === "font" ? (
              <span className="pick-glyph" style={{ fontFamily: option.fontStack }}>
                {option.glyph ?? "墨"}
              </span>
            ) : null}
            <span className="pick-name">{option.label}</span>
            {variant === "lineHeight" && option.note ? <span className="pick-note">{option.note}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/* ============================================================
 * 8. TypeSlider —— 排版浮层内滑块（每行字数 / 字号）
 *    原生 input[type=range] 保留键盘与无障碍能力，轨道与拇指自绘
 * ============================================================ */
export type TypeSliderProps = {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** 右侧显示值，如「38 字」「18 px」 */
  displayValue: string;
  /** aria-valuetext，如「38 字」「18 像素」 */
  valueText: string;
  onChange: (next: number) => void;
  onSliderPointerDown?: () => void;
  firstStepperRef?: RefObject<HTMLButtonElement | null>;
};

export function TypeSlider({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  displayValue,
  valueText,
  onChange,
  onSliderPointerDown,
  firstStepperRef,
}: TypeSliderProps) {
  const clamp = (next: number) => Math.max(min, Math.min(max, Math.round(next)));
  const progress = (value - min) / (max - min);
  return (
    <div className="type-field">
      <div className="type-label-row">
        <label className="type-label" id={`${id}-label`} htmlFor={id}>
          {label}
        </label>
        <output className="type-value" htmlFor={id}>
          {displayValue}
        </output>
      </div>
      <div className="type-slider-row" onPointerDown={onSliderPointerDown}>
        <button
          ref={firstStepperRef}
          className="type-step"
          type="button"
          aria-label={`减少${label}`}
          disabled={value <= min}
          onClick={() => onChange(clamp(value - step))}
        >
          <WhiteIcon name="minus" size={13} />
        </button>
        <div className="type-slider" style={{ "--p": progress } as CSSProperties}>
          <span className="type-rail" aria-hidden="true" />
          <span className="type-fill" aria-hidden="true" />
          <input
            id={id}
            className="type-range"
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            aria-label={label}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={value}
            aria-valuetext={valueText}
            onChange={(event) => onChange(clamp(Number(event.target.value)))}
          />
        </div>
        <button
          className="type-step"
          type="button"
          aria-label={`增加${label}`}
          disabled={value >= max}
          onClick={() => onChange(clamp(value + step))}
        >
          <WhiteIcon name="add" size={13} />
        </button>
      </div>
      <div className="type-ticks" aria-hidden="true">
        <span>{min}</span>
        <span>{max}</span>
      </div>
    </div>
  );
}

/* ============================================================
 * 9. TypePopover —— Aa 锚定排版浮层（320px）
 *    每行字数 / 字号：滑块；行距 / 字体：横向滚动选择器
 *    · 打开：定位到 Aa 下方纸页右侧留白（不遮正文列），空间不足向左 / 上翻转
 *    · 拖动滑块期间不重排浮层，松手后归位（避免纸页变宽时滑块从指针下跳走）
 *    · 受控：value + onChange；工程接入时 onChange → updateTypography（按作品保存）
 * ============================================================ */
export type TypePopoverProps = {
  open: boolean;
  anchorRef: RefObject<HTMLButtonElement | null>;
  value: TypographySettings;
  onChange: (next: TypographySettings) => void;
  onClose: (options?: { restoreFocus?: boolean }) => void;
  /** 正文列右缘（px）：用于判断纸页右侧留白是否足够；不传时按视口宽度估算 */
  textColumnRight?: number;
  savedHint?: string;
  className?: string;
};

export function TypePopover({
  open,
  anchorRef,
  value,
  onChange,
  onClose,
  textColumnRight,
  savedHint = "随作品保存",
  className = "",
}: TypePopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const firstStepperRef = useRef<HTMLButtonElement | null>(null);
  const draggingRef = useRef(false);
  const lineHeightLabelId = useId();
  const fontLabelId = useId();

  const place = useCallback(() => {
    const pop = popoverRef.current;
    const anchor = anchorRef.current;
    if (!pop || !anchor) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popW = pop.offsetWidth || 320;
    const popH = pop.offsetHeight || 460;
    const anchorRect = anchor.getBoundingClientRect();
    let left: number;
    let top: number;
    let side: "below" | "above" | "left" | "right" = "below";
    if (vw <= 1000) {
      // 窄窗：Aa 贴右缘，浮层翻转到按钮左侧
      left = Math.max(12, anchorRect.left - 8 - popW);
      top = Math.max(70, Math.min(vh - popH - 24, Math.round(anchorRect.top - 48)));
      side = "left";
    } else {
      const avoidRight = textColumnRight ?? anchorRect.right + 32;
      const spaceRight = vw - avoidRight - 12;
      if (popW <= spaceRight) {
        // 桌面默认：Aa 下方、纸页右侧留白；底部不足向上翻转
        left = vw - popW - 12;
        top = Math.round(anchorRect.bottom + 10);
        if (top + popH > vh - 24) {
          top = Math.max(70, Math.round(anchorRect.top - 10 - popH));
          side = "above";
        }
      } else if (anchorRect.right + 8 + popW <= vw - 12) {
        left = anchorRect.right + 8;
        top = Math.max(70, Math.min(vh - popH - 24, Math.round(anchorRect.top - 48)));
        side = "right";
      } else {
        left = Math.max(12, anchorRect.left - 8 - popW);
        top = Math.max(70, Math.min(vh - popH - 24, Math.round(anchorRect.top - 48)));
        side = "left";
      }
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    pop.dataset.side = side;
  }, [anchorRef, textColumnRight]);

  const requestClose = useCallback(
    (restoreFocus: boolean) => {
      onClose({ restoreFocus });
      if (restoreFocus) anchorRef.current?.focus({ preventScroll: true });
    },
    [anchorRef, onClose],
  );

  // 打开 / 数值变化后重算位置；拖动滑块期间跳过，松手后再归位
  useLayoutEffect(() => {
    if (!open || draggingRef.current) return;
    place();
  }, [open, value, place]);

  // 打开时聚焦首个控件（只在 open 切换时执行，数值变化不抢焦点）
  useEffect(() => {
    if (!open) return;
    firstStepperRef.current?.focus({ preventScroll: true });
  }, [open]);

  // 监听窗口尺寸与指针松开（拖动结束后让浮层归位 / 翻转）
  useEffect(() => {
    if (!open) return;
    const onResize = () => place();
    const onPointerUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      place();
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [open, place]);

  // Esc / 点外关闭；点空白画布归还焦点给 Aa，点正文等可聚焦元素不抢焦点
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        requestClose(true);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (popoverRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      const focusable = target.closest("textarea, input, button, a, select, [tabindex]");
      if (!focusable) event.preventDefault();
      requestClose(!focusable);
    };
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, anchorRef, requestClose]);

  if (!open) return null;

  const lineHeightOptions: ScrollPickerOption[] = LINE_HEIGHT_OPTIONS.map((option) => ({
    value: option.value,
    label: option.label,
    note: option.note,
  }));
  const fontOptions: ScrollPickerOption[] = FONT_OPTIONS.map((option) => ({
    value: option.value,
    label: option.label,
    glyph: "墨",
    fontStack: option.stack,
  }));

  return (
    <div
      ref={popoverRef}
      id="type-popover"
      className={`type-popover${className ? ` ${className}` : ""}`}
      role="dialog"
      aria-modal="false"
      aria-label="排版"
    >
      <div className="type-head">
        <h2 id="type-title">排版</h2>
        <button className="type-close" type="button" aria-label="关闭排版" onClick={() => requestClose(true)}>
          <WhiteIcon name="close" size={12} />
        </button>
      </div>

      <TypeSlider
        id="chars-range"
        label="每行字数"
        value={value.charsPerLine}
        min={CHARS_PER_LINE_MIN}
        max={CHARS_PER_LINE_MAX}
        displayValue={`${value.charsPerLine} 字`}
        valueText={`${value.charsPerLine} 字`}
        firstStepperRef={firstStepperRef}
        onSliderPointerDown={() => {
          draggingRef.current = true;
        }}
        onChange={(charsPerLine) => onChange({ ...value, charsPerLine })}
      />

      <TypeSlider
        id="size-range"
        label="字号"
        value={value.fontSize}
        min={FONT_SIZE_MIN}
        max={FONT_SIZE_MAX}
        displayValue={`${value.fontSize} px`}
        valueText={`${value.fontSize} 像素`}
        onSliderPointerDown={() => {
          draggingRef.current = true;
        }}
        onChange={(fontSize) => onChange({ ...value, fontSize })}
      />

      <div className="type-field">
        <div className="type-label-row">
          <span className="type-label" id={lineHeightLabelId}>
            行距
          </span>
        </div>
        <ScrollPicker
          label="行距"
          labelledBy={lineHeightLabelId}
          options={lineHeightOptions}
          value={value.lineHeight}
          variant="lineHeight"
          onChange={(next) => {
            if (next === "compact" || next === "body" || next === "relaxed") {
              onChange({ ...value, lineHeight: next });
            }
          }}
        />
      </div>

      <div className="type-field">
        <div className="type-label-row">
          <span className="type-label" id={fontLabelId}>
            字体
          </span>
        </div>
        <ScrollPicker
          label="字体"
          labelledBy={fontLabelId}
          options={fontOptions}
          value={value.fontFamily}
          variant="font"
          onChange={(next) => {
            if (next === "system" || next === "songti" || next === "heiti" || next === "kaiti") {
              onChange({ ...value, fontFamily: next });
            }
          }}
        />
      </div>

      <div className="type-foot">
        <button
          className="type-reset"
          type="button"
          data-ux="typography-reset"
          onClick={() => onChange({ ...DEFAULT_TYPOGRAPHY })}
        >
          恢复默认
        </button>
        <span className="type-saved">{savedHint}</span>
      </div>
    </div>
  );
}

/* ============================================================
 * 10. 使用示意（注释，不作为运行代码）
 * ------------------------------------------------------------
 * const [typography, setTypography] = useState<TypographySettings>(DEFAULT_TYPOGRAPHY);
 * const [newWorkOpen, setNewWorkOpen] = useState(false);
 * const [dialogMode, setDialogMode] = useState<"" | "search" | "notes">("");
 *
 * <div className="white-app" style={typographyCssVars(typography)}>
 *   <header className="top">
 *     <button className="work" ...>…</button>
 *     <TopActionCapsule
 *       noteCount={notes.length}
 *       newWorkOpen={newWorkOpen}
 *       searchOpen={dialogMode === "search"}
 *       notesOpen={dialogMode === "notes"}
 *       onNewWork={() => { setDialogMode(""); setNewWorkOpen((v) => !v); }}
 *       onSearch={() => { setNewWorkOpen(false); setDialogMode("search"); }}
 *       onNotes={() => { setNewWorkOpen(false); setDialogMode("notes"); }}
 *       onToggleFocus={toggleFocus}
 *     />
 *   </header>
 *   <main className="viewport"><article className="manuscript"><Sheet>…标题 / byline / textarea#writer…</Sheet></article></main>
 *   <CaretOverlay editorRef={editorRef} active={editorFocused && !titleEditing} revision={`${typography.fontSize}-${typography.lineHeight}-${typography.fontFamily}-${typography.charsPerLine}`} />
 *   <button className="type-anchor" aria-expanded={typeOpen} onClick={() => setTypeOpen((v) => !v)}>Aa</button>
 *   <TypePopover
 *     open={typeOpen}
 *     anchorRef={typeAnchorRef}
 *     value={typography}
 *     onChange={(next) => { setTypography(next); saveTypographySettings(activeProject.id, next); }}
 *     onClose={({ restoreFocus } = {}) => { setTypeOpen(false); if (restoreFocus) typeAnchorRef.current?.focus(); }}
 *     textColumnRight={editorRef.current?.getBoundingClientRect().right}
 *   />
 *   <NewWorkPopover
 *     open={newWorkOpen}
 *     anchorRef={capsuleRef}
 *     align="right"
 *     existingTitles={projects.map((p) => p.title)}
 *     onCreate={(title) => { const result = createAndSwitchWork(title); if (result.ok) showToast(`已新建作品《${title}》`); return result; }}
 *     onImport={() => { setNewWorkOpen(false); openWorksPanel(true); }}
 *     onClose={({ restoreFocus } = {}) => { setNewWorkOpen(false); if (restoreFocus) capsuleRef.current?.querySelector<HTMLButtonElement>("#new-work-seg")?.focus(); }}
 *   />
 *   <footer className="deck glass">…圆点…<NewChapterPill chapterCount={chapters.length} onCreate={createNewChapter} />…进度…</footer>
 * </div>
 * ============================================================ */
