import type { ChapterVersion, NovelProject } from "../types/story";
import { hasProjectEntry, readWorkVersions, saveWorkVersions } from "./storage";

export function countChars(value: string) {
  return Array.from(String(value || "").replace(/\s/gu, "")).length;
}

export function versionUid() {
  return `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createWorkVersion(
  chapterId: number,
  title: string,
  content: string,
  summary: string,
  savedAt = new Date().toISOString(),
): ChapterVersion {
  return {
    id: chapterId,
    chapterId,
    title,
    content,
    savedAt,
    wordCount: countChars(content),
    versionId: versionUid(),
    summary,
  };
}

export function versionKey(version: ChapterVersion) {
  return version.versionId || version.savedAt;
}

export function stripDraftIndent(text: string) {
  return String(text || "").replace(/^　　/gm, "");
}

export function firstLineOf(text: string, size = 30) {
  const flat = stripDraftIndent(text).replace(/\s+/gu, " ").trim();
  return flat.length > size ? `${flat.slice(0, size)}…` : flat;
}

export function formatWhen(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const a = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((b.getTime() - a.getTime()) / 86400000);
  const hm = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  if (diff === 0) return `今天 ${hm}`;
  if (diff === 1) return `昨天 ${hm}`;
  const md = `${date.getMonth() + 1}月${date.getDate()}日 ${hm}`;
  return date.getFullYear() === now.getFullYear() ? md : `${date.getFullYear()}年${md}`;
}

function seedVersionsText(content: string) {
  const paragraphs = stripDraftIndent(content)
    .split(/\n\s*\n/u)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!paragraphs.length) return null;
  const indent = (text: string) => `　　${text.replace(/\n\n/g, "\n\n　　")}`;
  if (paragraphs.length >= 3) {
    const cut2 = paragraphs.slice(0, Math.max(2, paragraphs.length - 1)).join("\n\n");
    const cut1 = paragraphs.slice(0, Math.max(1, Math.ceil(paragraphs.length * 0.55))).join("\n\n");
    return {
      recent: { summary: "调整本章结尾段落", content: indent(cut2), ageMs: 2 * 3600_000 },
      early: { summary: "初稿", content: indent(cut1), ageMs: 28 * 3600_000 },
    };
  }
  const half = paragraphs.join("\n\n").slice(0, Math.floor(content.length * 0.6)).trim();
  return {
    recent: null,
    early: { summary: "较早保存的版本", content: indent(half), ageMs: 26 * 3600_000 },
  };
}

/** Seeds prototype demo history once for the two built-in sample works. */
export function ensureSeedVersions(
  project: NovelProject,
  chapterContent: (chapterId: number) => string,
) {
  if (project.id !== "last-elevator" && project.id !== "rooftop-library") return;
  for (const chapter of project.chapters) {
    if (hasProjectEntry(project.id, `chapter.${chapter.id}.history`)) continue;
    const content = chapterContent(chapter.id);
    if (countChars(content) < 80) {
      saveWorkVersions(project.id, chapter.id, []);
      continue;
    }
    const seeded = seedVersionsText(content);
    if (!seeded) {
      saveWorkVersions(project.id, chapter.id, []);
      continue;
    }
    const now = Date.now();
    const list: ChapterVersion[] = [];
    if (seeded.recent) {
      list.push(
        createWorkVersion(
          chapter.id,
          chapter.title,
          seeded.recent.content,
          seeded.recent.summary,
          new Date(now - seeded.recent.ageMs).toISOString(),
        ),
      );
    }
    if (seeded.early) {
      list.push(
        createWorkVersion(
          chapter.id,
          chapter.title,
          seeded.early.content,
          seeded.early.summary,
          new Date(now - seeded.early.ageMs).toISOString(),
        ),
      );
    }
    saveWorkVersions(project.id, chapter.id, list);
  }
}

/** Appends a manual snapshot only when text differs from the latest version. */
export function recordManualSnapshot(
  projectId: string,
  chapterId: number,
  title: string,
  content: string,
  summary = "手动保存",
) {
  const list = readWorkVersions(projectId, chapterId);
  if (list[0] && list[0].content === content) return list[0];
  const version = createWorkVersion(chapterId, title, content, summary);
  saveWorkVersions(projectId, chapterId, [version, ...list]);
  return version;
}

export function restoreVersionWithBackup(
  projectId: string,
  chapterId: number,
  title: string,
  currentContent: string,
  target: ChapterVersion,
) {
  const list = readWorkVersions(projectId, chapterId);
  const backup = createWorkVersion(chapterId, title, currentContent, "恢复前自动备份");
  saveWorkVersions(projectId, chapterId, [backup, ...list]);
  return { backup, restoredId: versionKey(target) };
}

export function removeVersionById(projectId: string, chapterId: number, versionId: string) {
  const list = readWorkVersions(projectId, chapterId);
  const next = list.filter((version) => versionKey(version) !== versionId);
  saveWorkVersions(projectId, chapterId, next);
  return next;
}
