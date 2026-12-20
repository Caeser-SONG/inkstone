import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import type { TypographySettings } from "../../types/workbench";
import { defaultTypographySettings } from "../../services/workbenchData";
import {
  CHARS_PER_LINE_MAX,
  CHARS_PER_LINE_MIN,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  typographyFontOptions,
  typographyLineHeightOptions,
} from "../../services/typography";
import { WhiteIcon } from "./WhiteIcons";

type Props = {
  open: boolean;
  anchorRef: RefObject<HTMLButtonElement | null>;
  value: TypographySettings;
  onChange: (next: TypographySettings) => void;
  onClose: (options?: { restoreFocus?: boolean }) => void;
  savedHint?: string;
};

type TypeSliderProps = {
  id: string;
  label: string;
  minusLabel: string;
  plusLabel: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  displayValue: string;
  valueText: string;
  onChange: (next: number) => void;
  onSliderPointerDown?: () => void;
  firstStepperRef?: RefObject<HTMLButtonElement | null>;
};

function TypeSlider({
  id,
  label,
  minusLabel,
  plusLabel,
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
        <span className="type-label" id={`${id}-label`}>
          {label}
        </span>
        <output className="type-value" htmlFor={id}>
          {displayValue}
        </output>
      </div>
      <div className="type-slider-row" onPointerDown={onSliderPointerDown}>
        <button
          ref={firstStepperRef}
          id={id === "chars-range" ? "chars-minus" : id === "size-range" ? "size-minus" : undefined}
          className="type-step"
          type="button"
          aria-label={minusLabel}
          disabled={value <= min}
          onClick={() => onChange(clamp(value - step))}
        >
          <WhiteIcon name="minus" size={13} />
        </button>
        <div className="type-slider" id={`${id}-slider`} style={{ "--p": progress } as CSSProperties}>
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
          id={id === "chars-range" ? "chars-plus" : id === "size-range" ? "size-plus" : undefined}
          className="type-step"
          type="button"
          aria-label={plusLabel}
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

type PickerOption = { value: string; label: string; note?: string; glyph?: string; fontStack?: string };

function ScrollPicker({
  label,
  labelledBy,
  options,
  value,
  onChange,
  variant,
  attr,
}: {
  label: string;
  labelledBy: string;
  options: PickerOption[];
  value: string;
  onChange: (value: string) => void;
  variant: "lineHeight" | "font";
  attr: "data-lh" | "data-font";
}) {
  const pickerRef = useRef<HTMLDivElement | null>(null);

  const ensureVisible = useCallback((item: HTMLElement | null) => {
    const picker = pickerRef.current;
    if (!picker || !item) return;
    const reduceMotion =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior: ScrollBehavior = reduceMotion ? "auto" : "smooth";
    const left = item.offsetLeft - 2;
    const right = item.offsetLeft + item.offsetWidth + 2;
    if (left < picker.scrollLeft) picker.scrollTo({ left, behavior });
    else if (right > picker.scrollLeft + picker.clientWidth) picker.scrollTo({ left: right - picker.clientWidth, behavior });
  }, []);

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
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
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
      className="type-pick"
      id={`${variant === "lineHeight" ? "lh-pick" : "font-pick"}`}
      role="radiogroup"
      aria-label={label}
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
            {...{ [attr]: option.value }}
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

export function TypographyPopover({
  open,
  anchorRef,
  value,
  onChange,
  onClose,
  savedHint = "随作品保存",
}: Props) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const firstStepperRef = useRef<HTMLButtonElement | null>(null);
  const draggingRef = useRef(false);
  const lineLabelId = useId();
  const fontLabelId = useId();

  const place = useCallback(() => {
    const pop = popoverRef.current;
    const anchor = anchorRef.current;
    if (!pop || !anchor) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popW = pop.offsetWidth || 320;
    const popH = pop.offsetHeight || 460;
    const ar = anchor.getBoundingClientRect();
    const editor = document.querySelector<HTMLTextAreaElement>("#writer");
    const wr = editor?.getBoundingClientRect();
    const sideTop = Math.max(70, Math.min(vh - popH - 24, Math.round(ar.top - 48)));
    let left: number;
    let top: number;
    let side: "below" | "above" | "left" | "right" = "right";
    if (vw <= 1000) {
      left = Math.max(12, ar.left - 8 - popW);
      top = sideTop;
      side = "left";
    } else {
      const spaceRight = vw - (wr?.right ?? ar.right) - 12;
      if (popW <= spaceRight) {
        left = vw - popW - 12;
        top = Math.round(ar.bottom + 10);
        if (top + popH > vh - 24) {
          top = Math.max(70, Math.round(ar.top - 10 - popH));
          side = "above";
        } else side = "below";
      } else if (ar.right + 8 + popW <= vw - 12) {
        left = ar.right + 8;
        top = sideTop;
        side = "right";
      } else {
        left = Math.max(12, ar.left - 8 - popW);
        top = sideTop;
        side = "left";
      }
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    pop.dataset.side = side;
    pop.dataset.left = String(Math.round(left));
  }, [anchorRef]);

  const requestClose = useCallback(
    (restoreFocus: boolean) => {
      onClose({ restoreFocus });
      if (restoreFocus) anchorRef.current?.focus({ preventScroll: true });
    },
    [anchorRef, onClose],
  );

  useLayoutEffect(() => {
    if (!open || draggingRef.current) return;
    place();
  }, [open, value, place]);

  useEffect(() => {
    if (!open) return;
    firstStepperRef.current?.focus({ preventScroll: true });
  }, [open]);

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

  const lineHeightOptions: PickerOption[] = typographyLineHeightOptions.map((option) => ({
    value: option.value,
    label: option.label,
    note: option.note,
  }));
  const fontOptions: PickerOption[] = typographyFontOptions.map((option) => ({
    value: option.value,
    label: option.label === "系统字体" ? "系统" : option.label,
    glyph: "墨",
    fontStack: option.stack,
  }));

  return (
    <div
      ref={popoverRef}
      id="type-popover"
      className="type-popover"
      role="dialog"
      aria-modal="false"
      aria-label="排版"
      hidden={!open}
    >
      <div className="type-head">
        <h2 id="type-title">排版</h2>
        <button id="type-close" className="type-close" type="button" aria-label="关闭排版" onClick={() => requestClose(true)}>
          <WhiteIcon name="close" size={12} />
        </button>
      </div>

      <TypeSlider
        id="chars-range"
        label="每行字数"
        minusLabel="减少每行字数"
        plusLabel="增加每行字数"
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
        minusLabel="减小字号"
        plusLabel="增加字号"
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
          <span className="type-label" id={lineLabelId}>
            行距
          </span>
        </div>
        <ScrollPicker
          label="行距"
          labelledBy={lineLabelId}
          options={lineHeightOptions}
          value={value.lineHeight}
          attr="data-lh"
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
          attr="data-font"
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
          id="type-reset"
          type="button"
          data-ux="typography-reset"
          onClick={() => onChange({ ...defaultTypographySettings })}
        >
          恢复默认
        </button>
        <span className="type-saved">{savedHint}</span>
      </div>
    </div>
  );
}
