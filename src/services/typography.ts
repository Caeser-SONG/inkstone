import type {
  TypographyFont,
  TypographyLineHeight,
  TypographySettings,
} from "../types/workbench";

export const CHARS_PER_LINE_MIN = 30;
export const CHARS_PER_LINE_MAX = 80;
export const FONT_SIZE_MIN = 15;
export const FONT_SIZE_MAX = 20;
export const BODY_LETTER_SPACING_EM = 0.017;

export const typographyFontOptions: { value: TypographyFont; label: string; stack: string }[] = [
  {
    value: "system",
    label: "系统字体",
    stack: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif',
  },
  {
    value: "songti",
    label: "宋体",
    stack: '"Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", serif',
  },
  {
    value: "heiti",
    label: "黑体",
    stack: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
  },
  {
    value: "kaiti",
    label: "楷体",
    stack: '"Kaiti SC", "STKaiti", "KaiTi", "KaiTi_GB2312", serif',
  },
];

export const typographyLineHeightOptions: {
  value: TypographyLineHeight;
  label: string;
  note: string;
  lineHeight: number;
}[] = [
  { value: "compact", label: "紧凑", note: "1.60", lineHeight: 1.6 },
  { value: "body", label: "正文", note: "1.84", lineHeight: 1.84 },
  { value: "relaxed", label: "舒展", note: "2.05", lineHeight: 2.05 },
];

export function fontStackFor(font: TypographyFont) {
  return (
    typographyFontOptions.find((option) => option.value === font)?.stack ??
    typographyFontOptions[0].stack
  );
}

export function lineHeightFor(lineHeight: TypographyLineHeight) {
  return (
    typographyLineHeightOptions.find((option) => option.value === lineHeight)?.lineHeight ?? 1.84
  );
}

/**
 * Full-width CJK glyph advance is 1em for the available Chinese font stacks; add CSS
 * letter-spacing (0.017em) so the column holds exactly `charsPerLine` full-width characters.
 * CSS `ch` is avoided because it is the width of the Latin digit "0" (about half an em).
 */
export function cjkCharWidth(fontSize: number) {
  return fontSize * (1 + BODY_LETTER_SPACING_EM);
}

export function computeManuscriptWidth(typography: TypographySettings) {
  return Math.ceil(typography.charsPerLine * cjkCharWidth(typography.fontSize));
}

export function typographyCssVars(typography: TypographySettings): Record<string, string> {
  return {
    "--manuscript-width": `${computeManuscriptWidth(typography)}px`,
    "--body-font-size": `${typography.fontSize}px`,
    "--body-line-height": `${lineHeightFor(typography.lineHeight)}`,
    "--body-font-family": fontStackFor(typography.fontFamily),
    "--body-letter-spacing": `${BODY_LETTER_SPACING_EM}em`,
  };
}
