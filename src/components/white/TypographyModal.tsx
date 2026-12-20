import type { NovelProject } from "../../types/story";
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
import { ModalDialog } from "./ModalDialog";
import { WhiteIcon } from "./WhiteIcons";

type Props = {
  project: NovelProject;
  typography: TypographySettings;
  onChange: (next: TypographySettings) => void;
  onClose: () => void;
};

export function TypographyModal({ project, typography, onChange, onClose }: Props) {
  const update = (patch: Partial<TypographySettings>) => onChange({ ...typography, ...patch });

  const setChars = (raw: string) => {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    update({ charsPerLine: Math.max(CHARS_PER_LINE_MIN, Math.min(CHARS_PER_LINE_MAX, Math.round(value))) });
  };

  const setFontSize = (raw: string) => {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    update({ fontSize: Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, Math.round(value))) });
  };

  return (
    <ModalDialog
      open
      mode="typography"
      className="modal mode-typography"
      labelledBy="modal-title"
      initialFocus="#typography-chars"
      onClose={onClose}
    >
      <div className="modal-head">
        <div>
          <span className="eyebrow">工作台 · 排版</span>
          <h2 id="modal-title">排版</h2>
        </div>
        <button className="round" type="button" onClick={onClose} aria-label="关闭">
          <WhiteIcon name="close" size={14} />
        </button>
      </div>
      <div className="modal-body typography-body">
        <section className="settings-sec" aria-label="正文排版">
          <div className="sec-title">
            <WhiteIcon name="paragraph" size={16} />
            正文排版
          </div>

          <div className="typo-field">
            <div className="form-label">
              <span>每行字数</span>
              <strong className="typo-value" id="typography-chars-value">
                {typography.charsPerLine} 字
              </strong>
            </div>
            <div className="typo-slider-row">
              <input
                id="typography-chars"
                className="typo-slider"
                type="range"
                min={CHARS_PER_LINE_MIN}
                max={CHARS_PER_LINE_MAX}
                step={1}
                value={typography.charsPerLine}
                aria-label="每行字数"
                aria-valuemin={CHARS_PER_LINE_MIN}
                aria-valuemax={CHARS_PER_LINE_MAX}
                aria-valuenow={typography.charsPerLine}
                aria-valuetext={`${typography.charsPerLine} 字`}
                onChange={(event) => setChars(event.target.value)}
              />
              <input
                id="typography-chars-number"
                className="typo-number"
                type="number"
                min={CHARS_PER_LINE_MIN}
                max={CHARS_PER_LINE_MAX}
                step={1}
                value={typography.charsPerLine}
                aria-label="每行字数数值"
                onChange={(event) => setChars(event.target.value)}
              />
            </div>
            <p className="hint">只调整正文列宽度以容纳约 {typography.charsPerLine} 个中文字符，不改变字号、行距与字体。</p>
          </div>

          <div className="typo-field">
            <div className="form-label">
              <span>字号</span>
              <strong className="typo-value" id="typography-font-size-value">
                {typography.fontSize} px
              </strong>
            </div>
            <div className="typo-slider-row">
              <input
                id="typography-font-size"
                className="typo-slider"
                type="range"
                min={FONT_SIZE_MIN}
                max={FONT_SIZE_MAX}
                step={1}
                value={typography.fontSize}
                aria-label="字号"
                aria-valuemin={FONT_SIZE_MIN}
                aria-valuemax={FONT_SIZE_MAX}
                aria-valuenow={typography.fontSize}
                aria-valuetext={`${typography.fontSize} 像素`}
                onChange={(event) => setFontSize(event.target.value)}
              />
            </div>
          </div>

          <div className="typo-field">
            <div className="form-label">
              <span>行距</span>
            </div>
            <div className="seg" role="radiogroup" aria-label="行距">
              {typographyLineHeightOptions.map((option) => (
                <button
                  key={option.value}
                  className="seg-opt"
                  type="button"
                  role="radio"
                  data-line-height={option.value}
                  aria-checked={typography.lineHeight === option.value}
                  onClick={() => update({ lineHeight: option.value })}
                >
                  {option.label} · {option.note}
                </button>
              ))}
            </div>
          </div>

          <div className="typo-field">
            <div className="form-label">
              <span>字体</span>
            </div>
            <div className="seg" role="radiogroup" aria-label="字体">
              {typographyFontOptions.map((option) => (
                <button
                  key={option.value}
                  className="seg-opt"
                  type="button"
                  role="radio"
                  data-font-family={option.value}
                  aria-checked={typography.fontFamily === option.value}
                  style={{ fontFamily: option.stack }}
                  onClick={() => update({ fontFamily: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="typo-foot">
            <p className="detail-note">
              排版设置归属当前作品《{project.title}》，修改即时生效并按作品保存；切换作品各自保留。
            </p>
            <button
              className="btn-soft btn-sm"
              type="button"
              data-ux="typography-reset"
              onClick={() => onChange({ ...defaultTypographySettings })}
            >
              恢复默认
            </button>
          </div>
        </section>
      </div>
    </ModalDialog>
  );
}
