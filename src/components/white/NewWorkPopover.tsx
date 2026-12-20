import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { WhiteIcon } from "./WhiteIcons";

type CreateResult = { ok: boolean; error?: string } | void;

type Props = {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  buttonRef: RefObject<HTMLButtonElement | null>;
  existingTitles: string[];
  onCreate: (title: string) => CreateResult;
  onImport: () => void;
  onClose: (options?: { restoreFocus?: boolean }) => void;
};

export function NewWorkPopover({
  open,
  anchorRef,
  buttonRef,
  existingTitles,
  onCreate,
  onImport,
  onClose,
}: Props) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");

  const place = useCallback(() => {
    const pop = popoverRef.current;
    const anchor = anchorRef.current;
    if (!pop || !anchor) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popW = pop.offsetWidth || 324;
    const popH = pop.offsetHeight || 270;
    const rect = anchor.getBoundingClientRect();
    let left = rect.right - popW;
    left = Math.max(12, Math.min(vw - popW - 12, left));
    let top = Math.round(rect.bottom + 10);
    if (top + popH > vh - 12) top = Math.max(12, Math.round(top - popH - 62));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${top}px`;
    pop.dataset.align = "right";
  }, [anchorRef]);

  const requestClose = useCallback(
    (restoreFocus: boolean) => {
      onClose({ restoreFocus });
      if (restoreFocus) buttonRef.current?.focus({ preventScroll: true });
    },
    [buttonRef, onClose],
  );

  useLayoutEffect(() => {
    if (!open) return;
    setTitle("");
    setError("");
    composingRef.current = false;
    place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const focusInput = () => inputRef.current?.focus({ preventScroll: true });
    focusInput();
    const frame = window.requestAnimationFrame(focusInput);
    const onResize = () => place();
    window.addEventListener("resize", onResize);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || composingRef.current || event.keyCode === 229) return;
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
      if (buttonRef.current?.contains(target)) return;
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
  }, [open, anchorRef, buttonRef, requestClose]);

  const submit = () => {
    if (composingRef.current) return;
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
    onClose({ restoreFocus: false });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  return (
    <div
      ref={popoverRef}
      id="new-work-popover"
      className="new-work-popover"
      role="dialog"
      aria-modal="false"
      aria-labelledby="nw-title"
      hidden={!open}
    >
      <div className="nw-head">
        <h2 id="nw-title">新建作品</h2>
        <button className="nw-close" id="nw-close" type="button" aria-label="关闭新建作品" onClick={() => requestClose(true)}>
          <WhiteIcon name="close" size={12} />
        </button>
      </div>
      <form className="nw-form" id="nw-form" noValidate onSubmit={handleSubmit}>
        <label className="nw-label" htmlFor="nw-input">
          作品名
        </label>
        <div className={`nw-field${error ? " has-error" : ""}`} id="nw-field">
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
            aria-describedby={error ? "nw-error" : undefined}
            onChange={(event) => {
              setTitle(event.target.value);
              if (error) setError("");
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(event) => {
              composingRef.current = false;
              setTitle(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || composingRef.current || event.keyCode === 229) {
                if (event.key === "Enter") event.preventDefault();
                return;
              }
              if (event.key === "Enter") {
                event.preventDefault();
                if (!event.repeat) submit();
              }
            }}
          />
        </div>
        <p className="nw-error" id="nw-error" role="alert" hidden={!error}>
          <WhiteIcon name="alert" size={13} />
          <span>{error}</span>
        </p>
        <div className="nw-actions">
          <button className="btn-primary nw-submit" id="nw-submit" type="submit">
            <WhiteIcon name="add" size={14} />
            <span>创建并开始写作</span>
          </button>
        </div>
        <button className="nw-import" id="nw-import" type="button" onClick={onImport}>
          <WhiteIcon name="upload" size={13} />
          <span>从文件导入…</span>
        </button>
        <p className="nw-hint">新作品保存在本机，可随时在左上角切换。</p>
      </form>
    </div>
  );
}
