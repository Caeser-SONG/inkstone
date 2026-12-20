import { countWords, seedProjects, seedSavedChapters, seedWritingPosition, whiteSeedBooks } from "../data/whiteBooks";
import type { WritingPosition } from "../types/serialHandoff";
import type { NovelProject } from "../types/story";
import {
  hasStoredProjects,
  readActiveProjectId,
  readProjects,
  readSavedChapters,
  readWhiteDrafts,
  saveActiveProjectId,
  saveProjects,
  saveSavedChapter,
  saveSavedChapters,
  saveWritingPosition,
} from "./storage";

async function persistSeedChapters(project: NovelProject) {
  const chapters = seedSavedChapters(project.id);
  saveSavedChapters(project.id, chapters);
  for (const chapter of chapters) {
    await saveSavedChapter(project.id, project.title, chapter);
  }
}

async function seedFreshWorkspace(): Promise<{ projects: NovelProject[]; activeProjectId: string }> {
  const projects = seedProjects();
  saveProjects(projects);
  saveActiveProjectId(seedWritingPosition.projectId);
  for (const project of projects) await persistSeedChapters(project);
  const position: WritingPosition = {
    chapterId: seedWritingPosition.chapterId,
    cursorOffset: seedWritingPosition.cursorOffset,
    scrollTop: seedWritingPosition.scrollTop,
  };
  await saveWritingPosition(seedWritingPosition.projectId, position);
  return { projects, activeProjectId: seedWritingPosition.projectId };
}

/**
 * Seeds the two demo works on a brand-new install while preserving any real legacy
 * project data that was already stored under the inkstone.* keys.
 */
export async function ensureWhiteWorkspace(): Promise<{ projects: NovelProject[]; activeProjectId: string }> {
  if (!hasStoredProjects()) {
    // Very old releases stored only the legacy demo project's saved chapters.
    const legacySaved = readSavedChapters("demo-project");
    if (!legacySaved.length) return seedFreshWorkspace();
    const legacyProject = readProjects()[0];
    const chapters = legacyProject.chapters.some((chapter) => legacySaved.every((saved) => chapter.id !== saved.id))
      ? [...legacyProject.chapters, ...legacySaved.filter((saved) => !legacyProject.chapters.some((chapter) => chapter.id === saved.id)).map((saved) => ({
          id: saved.id,
          title: saved.title,
          words: countWords(saved.content).toLocaleString("zh-CN"),
          status: "ready" as const,
        }))]
      : legacyProject.chapters;
    const preserved: NovelProject = { ...legacyProject, chapters };
    const projects = [preserved, ...seedProjects().filter((book) => book.id !== preserved.id)];
    saveProjects(projects);
    saveActiveProjectId(preserved.id);
    for (const project of projects) {
      if (project.id !== preserved.id) await persistSeedChapters(project);
    }
    return { projects, activeProjectId: preserved.id };
  }

  const stored = readProjects();
  const legacyOnly =
    stored.length === 1 &&
    stored[0].id === "demo-project" &&
    stored[0].title === "归舟书局" &&
    readSavedChapters("demo-project").length === 0 &&
    !Object.keys(readWhiteDrafts("demo-project")).length;
  if (legacyOnly) return seedFreshWorkspace();

  const projects = stored.length ? stored : seedProjects();
  if (!stored.length) return seedFreshWorkspace();

  for (const project of projects) {
    const seed = whiteSeedBooks.find((book) => book.id === project.id);
    if (!seed) continue;
    const hasSaved = readSavedChapters(project.id).length > 0;
    const hasDrafts = Object.keys(readWhiteDrafts(project.id)).length > 0;
    if (!hasSaved && !hasDrafts) await persistSeedChapters(project);
  }
  const activeProjectId = readActiveProjectId(projects);
  saveActiveProjectId(activeProjectId);
  return { projects, activeProjectId };
}
