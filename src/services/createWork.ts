import type { Chapter, NovelProject, SavedChapter } from "../types/story";
import type { ParsedImport } from "./importWorks";
import { toDraft } from "./importWorks";
import { initNewWorkData } from "./workbenchData";
import { countChars, createWorkVersion } from "./versionService";
import {
  saveSavedChapter,
  saveSavedChapters,
  saveWhiteDrafts,
  saveWorkVersions,
} from "./storage";

function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
}

export function uniqueWorkTitle(title: string, existing: NovelProject[]) {
  const base = title.trim() || "未命名作品";
  if (!existing.some((project) => project.title === base)) return base;
  let index = 2;
  while (existing.some((project) => project.title === `${base}（${index}）`)) index++;
  return `${base}（${index}）`;
}

export function makeDraftMapForChapters(
  chapters: { id: number; content: string }[],
): Record<number, string> {
  const drafts: Record<number, string> = {};
  for (const chapter of chapters) drafts[chapter.id] = chapter.content;
  return drafts;
}

export function createBlankProject(title: string, existing: NovelProject[]): NovelProject {
  const id = uid("work");
  const project: NovelProject = {
    id,
    title: uniqueWorkTitle(title, existing),
    createdAt: new Date().toISOString(),
    chapters: [{ id: 1, title: "未命名章节", words: "0", status: "draft" }],
  };
  initNewWorkData(id);
  saveWhiteDrafts(id, { 1: "" });
  saveSavedChapters(id, []);
  saveWorkVersions(id, 1, []);
  return project;
}

export async function createImportedProject(
  parsed: ParsedImport,
  filename: string,
  existing: NovelProject[],
): Promise<NovelProject> {
  const id = uid("import");
  const title = uniqueWorkTitle(parsed.title || filename.replace(/\.[^.]+$/u, "") || "导入作品", existing);
  const chaptersInput = parsed.chapters.length
    ? parsed.chapters
    : [{ title: "未命名章节", content: "" }];
  const chapters: Chapter[] = chaptersInput.map((chapter, index) => ({
    id: index + 1,
    title: String(chapter.title || "未命名章节").slice(0, 40),
    words: countChars(chapter.content).toLocaleString("zh-CN"),
    status: "ready",
  }));
  const project: NovelProject = {
    id,
    title,
    createdAt: new Date().toISOString(),
    chapters,
  };
  initNewWorkData(id);
  const drafts: Record<number, string> = {};
  const saved: SavedChapter[] = [];
  const now = new Date().toISOString();
  for (let index = 0; index < chaptersInput.length; index++) {
    const chapter = chapters[index];
    const draft = toDraft(chaptersInput[index].content);
    drafts[chapter.id] = draft;
    const savedChapter: SavedChapter = {
      id: chapter.id,
      title: chapter.title,
      content: draft,
      savedAt: now,
    };
    saved.push(savedChapter);
    await saveSavedChapter(id, title, savedChapter);
    const version =
      draft && countChars(draft) > 0
        ? createWorkVersion(chapter.id, chapter.title, draft, "导入时的文本", now)
        : null;
    saveWorkVersions(id, chapter.id, version ? [version] : []);
  }
  saveSavedChapters(id, saved);
  saveWhiteDrafts(id, drafts);
  return project;
}
