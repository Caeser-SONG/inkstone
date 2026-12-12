import { useLayoutEffect, useRef, type CSSProperties } from "react";
import type { WritingPosition } from "../types/serialHandoff";
import type { EditorPreferences } from "../types/story";

const fontFamilies: Record<EditorPreferences["fontFamily"], string> = {
  songti: '"Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", serif',
  songtiLight: '"Songti SC Light", "Songti SC", "STSong", "SimSun", serif',
  kaiti: '"Kaiti SC", "STKaiti", "KaiTi", "KaiTi_GB2312", serif',
  fangsong: '"STFangsong", "FangSong", "FangSong_GB2312", serif',
  heiti: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
  hiragino: '"Hiragino Sans GB", "PingFang SC", "Microsoft YaHei", sans-serif',
  system: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
};

const paragraphGaps: Record<EditorPreferences["paragraphStyle"], string> = {
  compact: "0.55em",
  body: "1.05em",
  relaxed: "1.65em",
};

function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toEditorHtml(text: string) {
  if (!text.trim()) return "";
  const paragraphs = text.replace(/\r\n/g, "\n").split("\n\n");
  return paragraphs
    .map(
      (paragraph) =>
        `<p>${paragraph ? escapeHtml(paragraph).replace(/\n/g, "<br />") : "<br />"}</p>`,
    )
    .join("");
}

function editorText(editor: HTMLElement) {
  return editor.innerText.replace(/\r\n/g, "\n");
}

// Range text omits block and BR separators. Map its text-node offsets
// to innerText, the plain-text representation used when saving a chapter.
function textSpans(editor: HTMLElement) {
  const text = editorText(editor);
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  const spans: { node: Text; offset: number; flatStart: number }[] = [];
  let offset = 0;
  let flatStart = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const start = text.indexOf(node.data, offset);
    if (start >= 0) {
      spans.push({ node, offset: start, flatStart });
      offset = start + node.length;
    }
    flatStart += node.length;
  }
  return spans;
}

function cursorOffset(editor: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.focusNode || !editor.contains(selection.focusNode)) return undefined;
  const spans = textSpans(editor);
  const direct = spans.find((span) => span.node === selection.focusNode);
  if (direct) return direct.offset + selection.focusOffset;
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.setEnd(selection.focusNode, selection.focusOffset);
  const flat = range.toString().length;
  const span = spans.find(({ flatStart, node }) => flat <= flatStart + node.length);
  return span ? span.offset + Math.max(0, flat - span.flatStart) : editorText(editor).length;
}

function restoreCursor(editor: HTMLElement, offset: number) {
  const selection = window.getSelection();
  if (!selection) return;
  const spans = textSpans(editor);
  const next = spans.find((span) => span.offset + span.node.length >= offset);
  const span = next ?? spans[spans.length - 1];
  const range = document.createRange();
  if (span) range.setStart(span.node, Math.min(span.node.length, Math.max(0, offset - span.offset)));
  else range.selectNodeContents(editor);
  range.collapse(Boolean(span));
  editor.focus({ preventScroll: true });
  selection.removeAllRanges();
  selection.addRange(range);
}

export function ComfortableEditor({
  activeChapter,
  chapterTitle,
  draft,
  setDraft,
  preferences,
  restorePosition,
  onPosition,
}: {
  activeChapter: number;
  chapterTitle: string;
  draft: string;
  setDraft: (value: string) => void;
  preferences: EditorPreferences;
  restorePosition?: WritingPosition | null;
  onPosition: (position: WritingPosition) => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const displayedChapterRef = useRef<number | null>(null);
  const positions = useRef(new Map<number, WritingPosition>());
  const appliedRestore = useRef<WritingPosition | null>(null);
  const pending = useRef<WritingPosition | null>(null);
  const lastSent = useRef<WritingPosition | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const positionCallback = useRef(onPosition);
  positionCallback.current = onPosition;

  const flush = () => {
    window.clearTimeout(timer.current);
    const position = pending.current;
    pending.current = null;
    const last = lastSent.current;
    if (!position || (last?.chapterId === position.chapterId &&
      last.cursorOffset === position.cursorOffset && last.scrollTop === position.scrollTop)) return;
    lastSent.current = position;
    positionCallback.current(position);
  };
  const lastTypedDraftRef = useRef(draft);

  const resizeEditor = () => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.style.minHeight = `${Math.max(300, editor.scrollHeight)}px`;
  };

  useLayoutEffect(() => {
    const editor = editorRef.current;
    const viewport = viewportRef.current;
    if (!editor) return;
    const changedChapter = displayedChapterRef.current !== activeChapter;
    const restoring = restorePosition?.chapterId === activeChapter && restorePosition !== appliedRestore.current;
    if (changedChapter) flush();
    const isLocalTyping =
      document.activeElement === editor &&
      !changedChapter &&
      draft === lastTypedDraftRef.current;

    // ContentEditable must stay uncontrolled while the user is typing. Replacing
    // its HTML on each input resets the selection and makes subsequent text land
    // in new blocks (which looked like vertical input).
    if (!isLocalTyping && editorText(editor) !== draft) {
      editor.innerHTML = toEditorHtml(draft);
    }
    displayedChapterRef.current = activeChapter;
    resizeEditor();
    if ((changedChapter || restoring) && viewport) {
      const position = restoring ? restorePosition : positions.current.get(activeChapter);
      if (restoring) {
        appliedRestore.current = restorePosition;
        restoreCursor(editor, restorePosition.cursorOffset);
      }
      viewport.scrollTop = position?.scrollTop ?? 0;
      if (activeChapter) {
        const next = { chapterId: activeChapter, cursorOffset: position?.cursorOffset ?? 0, scrollTop: viewport.scrollTop };
        positions.current.set(activeChapter, next);
        pending.current = next;
        flush();
      }
    }
  }, [activeChapter, draft, restorePosition]);

  useLayoutEffect(() => {
    const record = (selectionChanged: boolean) => {
      const editor = editorRef.current;
      const viewport = viewportRef.current;
      const chapterId = displayedChapterRef.current;
      if (!editor || !viewport || !chapterId) return;
      const offset = selectionChanged ? cursorOffset(editor) : undefined;
      if (selectionChanged && offset === undefined) return;
      const position = {
        chapterId,
        cursorOffset: offset ?? positions.current.get(chapterId)?.cursorOffset ?? 0,
        scrollTop: viewport.scrollTop,
      };
      positions.current.set(chapterId, position);
      pending.current = position;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 200);
    };
    const onSelection = () => record(true);
    const onScroll = () => record(false);
    const viewport = viewportRef.current;
    document.addEventListener("selectionchange", onSelection);
    viewport?.addEventListener("scroll", onScroll);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      document.removeEventListener("selectionchange", onSelection);
      viewport?.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      flush();
    };
  }, []);

  const editorStyle = {
    fontFamily: fontFamilies[preferences.fontFamily],
    fontSize: `${preferences.fontSize}px`,
    lineHeight: 1.58,
    "--paragraph-gap": paragraphGaps[preferences.paragraphStyle],
  } as CSSProperties;
  return (
    <div
      className="writing-viewport"
      ref={viewportRef}

    >
      <article className="paper" aria-label="小说正文编辑器">
        <header className="chapter-heading">
          <span>第一卷 · 回城</span>
          <h1>
            第{activeChapter || "—"}章 {chapterTitle}
          </h1>
          <p>2026年8月8日 · 本章草稿</p>
        </header>
        <div className="editor-shell">
          {!draft.trim() && (
            <span className="editor-placeholder" aria-hidden="true">
              开始写作…
            </span>
          )}
          <div
            ref={editorRef}
            className="text-editor"
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label="正文内容"
            spellCheck={false}
            style={editorStyle}
            onInput={(event) => {
              const nextDraft = editorText(event.currentTarget);
              lastTypedDraftRef.current = nextDraft;
              setDraft(nextDraft);
              resizeEditor();
            }}
          />
        </div>
        <div className="writing-breathing-room" aria-hidden="true" />
      </article>
    </div>
  );
}
