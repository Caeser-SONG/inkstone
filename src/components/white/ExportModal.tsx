import { useMemo, useState } from "react";
import type { NovelProject } from "../../types/story";
import type { WhiteNote } from "../../services/storage";
import {
  buildExportMarkdown,
  copyTextToClipboard,
  exportFileName,
  exportStats,
  notesInExportScope,
  triggerMarkdownDownload,
} from "../../services/exportWorks";
import { ModalDialog } from "./ModalDialog";
import { WhiteIcon } from "./WhiteIcons";

type Props = {
  project: NovelProject;
  drafts: Record<number, string>;
  notes: WhiteNote[];
  initialChapterId: number;
  onClose: () => void;
};

export function ExportModal({ project, drafts, notes, initialChapterId, onClose }: Props) {
  const chapterIndex = Math.max(
    0,
    project.chapters.findIndex((chapter) => chapter.id === initialChapterId),
  );
  const chapterId = project.chapters[chapterIndex]?.id ?? project.chapters[0]?.id ?? 0;
  const [scope, setScope] = useState<"chapter" | "work">("chapter");
  const [titles, setTitles] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [feedbackKind, setFeedbackKind] = useState<"" | "ok" | "err">("");

  const scopedNotes = notesInExportScope(project, notes, { scope, chapterId });
  const notesAvailable = scopedNotes.length > 0;
  const effectiveNotes = notesAvailable && includeNotes;
  const markdown = useMemo(
    () =>
      buildExportMarkdown(project, drafts, notes, {
        scope,
        titles,
        notes: effectiveNotes,
        chapterId,
      }),
    [project, drafts, notes, scope, titles, effectiveNotes, chapterId],
  );
  const stats = exportStats(markdown);
  const filename = exportFileName(project, chapterId, scope);
  const chapter = project.chapters[chapterIndex];

  const report = (text: string, kind: "" | "ok" | "err") => {
    setFeedback(text);
    setFeedbackKind(kind);
  };

  const handleDownload = () => {
    try {
      triggerMarkdownDownload(markdown, filename);
      report(`已生成 ${filename}，浏览器已开始下载。`, "ok");
    } catch {
      report("下载失败：当前环境不支持生成文件。", "err");
    }
  };

  const handleCopy = async () => {
    report("正在复制…", "");
    const ok = await copyTextToClipboard(markdown);
    if (ok) report(`已复制 Markdown 到剪贴板（${stats.chars.toLocaleString("zh-CN")} 字符）。`, "ok");
    else report("复制失败：请选中上方预览文本手动复制。", "err");
  };

  return (
    <ModalDialog
      open
      mode="export"
      className="modal mode-export"
      labelledBy="modal-title"
      initialFocus={`[data-export-scope="${scope}"]`}
      onClose={onClose}
    >
      <div className="modal-head">
        <div>
          <span className="eyebrow">导出 · Markdown</span>
          <h2 id="modal-title">导出 Markdown</h2>
        </div>
        <button className="round" type="button" onClick={onClose} aria-label="关闭">
          <WhiteIcon name="close" size={14} />
        </button>
      </div>
      <div className="modal-body">
        <p className="export-work">
          将 <strong>《{project.title}》</strong> 导出为纯文本 Markdown 文件
        </p>
        <div className="form-block">
          <div className="form-label">范围</div>
          <div className="seg" role="radiogroup" aria-label="导出范围">
            <button
              className="seg-opt"
              type="button"
              role="radio"
              data-export-scope="chapter"
              aria-checked={scope === "chapter"}
              onClick={() => {
                setScope("chapter");
                report("", "");
              }}
            >
              当前章 · 第 {chapterIndex + 1} 章 {chapter?.title ?? ""}
            </button>
            <button
              className="seg-opt"
              type="button"
              role="radio"
              data-export-scope="work"
              aria-checked={scope === "work"}
              onClick={() => {
                setScope("work");
                report("", "");
              }}
            >
              整部作品 · {project.chapters.length} 章
            </button>
          </div>
        </div>
        <div className="form-block">
          <div className="form-label">选项</div>
          <label className="check-row">
            <input
              type="checkbox"
              id="export-titles"
              checked={titles}
              onChange={(event) => setTitles(event.target.checked)}
            />
            <span>包含作品标题与章节名</span>
          </label>
          <label className={`check-row ${notesAvailable ? "" : "disabled"}`}>
            <input
              type="checkbox"
              id="export-notes"
              checked={effectiveNotes}
              disabled={!notesAvailable}
              onChange={(event) => setIncludeNotes(event.target.checked)}
            />
            <span id="export-notes-label">
              {notesAvailable
                ? `附上作者手记（${scopedNotes.length} 条批注）`
                : "附上作者手记（当前范围暂无批注）"}
            </span>
          </label>
        </div>
        <div className="form-block">
          <div className="form-label">
            预览 <span className="muted" id="export-chars">共 {stats.chars.toLocaleString("zh-CN")} 字符 · {stats.lines} 行</span>
          </div>
          <pre className="md-preview" id="export-preview" tabIndex={0} aria-label="Markdown 预览">
            {markdown}
          </pre>
        </div>
        <div className="modal-actions">
          <button className="btn-soft" type="button" data-ux="export-copy" onClick={() => void handleCopy()}>
            <WhiteIcon name="copy" size={14} />
            复制 Markdown
          </button>
          <button className="btn-primary" type="button" data-ux="export-download" onClick={handleDownload}>
            <WhiteIcon name="download" size={14} />
            下载 .md
          </button>
        </div>
        <p className={`feedback ${feedbackKind}`} id="export-feedback" role="status">
          {feedback}
        </p>
      </div>
    </ModalDialog>
  );
}
