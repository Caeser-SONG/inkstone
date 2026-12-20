import type { NovelProject } from "../types/story";
import type { WhiteNote } from "./storage";
import { countChars, stripDraftIndent } from "./versionService";

export type ExportOptions = {
  scope: "chapter" | "work";
  titles: boolean;
  notes: boolean;
  chapterId: number;
};

export function notesInExportScope(
  _project: NovelProject,
  notes: WhiteNote[],
  options: Pick<ExportOptions, "scope" | "chapterId">,
) {
  if (options.scope === "work") return notes;
  return notes.filter((note) => note.chapterId === options.chapterId);
}

export function buildExportMarkdown(
  project: NovelProject,
  drafts: Record<number, string>,
  notes: WhiteNote[],
  options: ExportOptions,
) {
  const chapters =
    options.scope === "work"
      ? project.chapters
      : project.chapters.filter((chapter) => chapter.id === options.chapterId);
  const out: string[] = [];
  if (options.titles) out.push(`# ${project.title}`);
  chapters.forEach((chapter) => {
    const index = project.chapters.findIndex((item) => item.id === chapter.id);
    const body = stripDraftIndent(drafts[chapter.id] || "").trim();
    let block = "";
    if (options.titles) block += `## 第 ${index + 1} 章 ${chapter.title}\n\n`;
    block += body;
    out.push(block);
  });
  let markdown = out.join("\n\n").trim();
  if (options.notes) {
    const scoped = notesInExportScope(project, notes, options);
    if (scoped.length) {
      const groups = new Map<number, WhiteNote[]>();
      for (const note of scoped) {
        const list = groups.get(note.chapterId) || [];
        list.push(note);
        groups.set(note.chapterId, list);
      }
      const ordered = Array.from(groups.keys()).sort(
        (a, b) =>
          project.chapters.findIndex((chapter) => chapter.id === a) -
          project.chapters.findIndex((chapter) => chapter.id === b),
      );
      let noteBlock = options.titles ? "## 作者手记" : "作者手记";
      for (const chapterId of ordered) {
        const chapterIndex = project.chapters.findIndex((chapter) => chapter.id === chapterId);
        const chapter = project.chapters[chapterIndex];
        if (!chapter) continue;
        noteBlock += `\n\n### 第 ${chapterIndex + 1} 章 ${chapter.title}\n`;
        for (const note of groups.get(chapterId) || []) {
          noteBlock += `\n> ${String(note.quote || "").replace(/\n+/gu, " ")}\n\n${note.text}\n`;
        }
      }
      markdown += `\n\n---\n\n${noteBlock.trim()}`;
    }
  }
  return `${markdown.trim()}\n`;
}

function safeName(value: string) {
  return String(value || "").replace(/[\\/:*?"<>|]/g, "_").trim() || "未命名";
}

export function exportFileName(
  project: NovelProject,
  chapterId: number,
  scope: "chapter" | "work",
) {
  if (scope === "work") return `${safeName(project.title)}.md`;
  const index = project.chapters.findIndex((chapter) => chapter.id === chapterId);
  const chapter = project.chapters[index];
  return `${safeName(project.title)}-第${index + 1}章-${safeName(chapter?.title || "未命名章节")}.md`;
}

export function exportStats(markdown: string) {
  return {
    chars: countChars(markdown),
    lines: markdown.split("\n").length,
  };
}

export async function copyTextToClipboard(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to execCommand */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function triggerMarkdownDownload(markdown: string, filename: string) {
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
