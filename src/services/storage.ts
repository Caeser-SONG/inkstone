import { migrateModelSettings, type ModelSettingsData } from "./modelProviders";
import type { SerialHandoffState, WritingPosition } from "../types/serialHandoff";
import { chapters as demoChapters } from "../data/demo";
import { initializeNativeStore, removeNativeEntry, writeNativeChapter, writeNativeEntry, type StorageLocation } from "./nativeStore";
import type { ActiveWritingSession, ChapterGuide, ChapterVersion, CreativeCharter, EditorPreferences, LibraryItem, NovelProject, SavedChapter, StoryAnalysis, WorkshopRound, WritingSession, WritingSkill } from "../types/story";

const modelConfigKey = "inkstone.model-config";
const projectsKey = "inkstone.projects";
const activeProjectKey = "inkstone.active-project";
const legacySavedChaptersKey = "inkstone.saved-chapters";
const legacyStoryAnalysisKey = "inkstone.story-analysis";
const demoProjectId = "demo-project";
const cache = new Map<string, string>();
let nativeStoreActive = false;
const queuedWrites = new Map<string, { pending: Promise<void>; persisted: string | null }>();
const handoffListeners = new Map<string, Set<() => void>>();

function readValue(key: string) {
  return cache.get(key) ?? localStorage.getItem(key);
}

function persistEntry(key: string, value: string) {
  if (!nativeStoreActive) { localStorage.setItem(key, value); return; }
  void writeNativeEntry(key, value).catch((error) => console.error("无法写入墨舟本地数据库", error));
}

function writeValue(key: string, value: string, writeNative = true) {
  cache.set(key, value);
  if (writeNative) persistEntry(key, value);
  else if (!nativeStoreActive) localStorage.setItem(key, value);
}

function removeValue(key: string) {
  cache.delete(key);
  if (!nativeStoreActive) { localStorage.removeItem(key); return; }
  void removeNativeEntry(key).catch((error) => console.error("无法更新墨舟本地数据库", error));
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const value = readValue(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

/** Starts the native SQLite repository and makes the in-memory cache authoritative for this app session. */
export async function initializePersistentStorage(): Promise<StorageLocation> {
  const { location, entries } = await initializeNativeStore();
  cache.clear();
  Object.entries(entries).forEach(([key, value]) => cache.set(key, value));
  nativeStoreActive = location.mode === "native";
  return location;
}

export function readModelConfig(): ModelSettingsData {
  return migrateModelSettings(readJson<Parameters<typeof migrateModelSettings>[0]>(modelConfigKey, {}));
}
export function saveModelConfig(config: ModelSettingsData) { writeValue(modelConfigKey, JSON.stringify(config)); }

const defaultProject: NovelProject = { id: demoProjectId, title: "归舟书局", createdAt: "2026-08-08T00:00:00.000Z", chapters: demoChapters };

export function readProjects(): NovelProject[] { return readJson<NovelProject[]>(projectsKey, [defaultProject]); }
export function saveProjects(projects: NovelProject[]) {
  const pending = saveQueuedEntry(projectsKey, projects);
  void pending.catch((error) => console.error("无法写入作品目录", error));
  return pending;
}
export function deletedChapterIds(projectId: string) {
  return readProjects().find((project) => project.id === projectId)?.deletedChapterIds ?? [];
}
export function readActiveProjectId(projects: NovelProject[]) { return readValue(activeProjectKey) || projects[0]?.id || demoProjectId; }
export function saveActiveProjectId(projectId: string) { writeValue(activeProjectKey, projectId); }

const savedChaptersKey = (projectId: string) => `inkstone.project.${projectId}.saved-chapters`;
const storyAnalysisKey = (projectId: string) => `inkstone.project.${projectId}.story-analysis`;
const chapterHistoryKey = (projectId: string, chapterId: number) => `inkstone.project.${projectId}.chapter.${chapterId}.history`;
const libraryKey = (projectId: string) => `inkstone.project.${projectId}.library`;
const skillsKey = (projectId: string) => `inkstone.project.${projectId}.skills`;
const editorPreferencesKey = (projectId: string) => `inkstone.project.${projectId}.editor-preferences`;
const activeWritingSessionKey = (projectId: string) => `inkstone.project.${projectId}.active-writing-session`;
const writingSessionsKey = (projectId: string) => `inkstone.project.${projectId}.writing-sessions`;
const workshopRoundsKey = (projectId: string) => `inkstone.project.${projectId}.workshop-rounds`;
const chapterGuideKey = (projectId: string, chapterId: number) => `inkstone.project.${projectId}.chapter.${chapterId}.guide`;
const creativeCharterKey = (projectId: string) => `inkstone.project.${projectId}.creative-charter`;
const defaultEditorPreferences: EditorPreferences = { paragraphStyle: "body", fontFamily: "songti", fontSize: 17 };
const defaultCreativeCharter: CreativeCharter = { perspective: "", tone: "", audience: "", pacing: "", boundaries: "", prohibitions: "", updatedAt: "" };

function readSavedChapterSnapshot(projectId: string) {
  const scoped = readJson<SavedChapter[] | null>(savedChaptersKey(projectId), null);
  return scoped || (projectId === demoProjectId ? readJson<SavedChapter[]>(legacySavedChaptersKey, []) : []);
}

export function readSavedChapters(projectId: string): SavedChapter[] {
  const chapters = readSavedChapterSnapshot(projectId);
  const deleted = new Set(deletedChapterIds(projectId));
  return deleted.size ? chapters.filter((chapter) => !deleted.has(chapter.id)) : chapters;
}

/** Updates the in-memory chapter index. Native saves are intentionally per-chapter to scale to long works. */
export function saveSavedChapters(projectId: string, chapters: SavedChapter[]) {
  const deleted = new Set(deletedChapterIds(projectId));
  const archived = deleted.size ? readSavedChapterSnapshot(projectId).filter((chapter) => deleted.has(chapter.id)) : [];
  writeValue(savedChaptersKey(projectId), JSON.stringify([...chapters, ...archived]), false);
}
export async function saveSavedChapter(projectId: string, projectTitle: string, chapter: SavedChapter) { await writeNativeChapter(projectId, projectTitle, chapter); }

export function readStoryAnalysis(projectId: string): StoryAnalysis | null {
  const scoped = readJson<StoryAnalysis | null>(storyAnalysisKey(projectId), null);
  const analysis = scoped || (projectId === demoProjectId ? readJson<StoryAnalysis | null>(legacyStoryAnalysisKey, null) : null);
  const deleted = new Set(deletedChapterIds(projectId));
  if (!analysis || !deleted.size) return analysis;
  const visible = (item: { evidence: { chapterId: number }[] }) =>
    !item.evidence.length || item.evidence.some(({ chapterId }) => !deleted.has(chapterId));
  return {
    ...analysis,
    memories: analysis.memories?.filter(visible),
    checks: analysis.checks?.filter(visible),
    changes: analysis.changes?.filter(visible),
  };
}
export function saveStoryAnalysis(projectId: string, analysis: StoryAnalysis) { writeValue(storyAnalysisKey(projectId), JSON.stringify(analysis)); }

export function readChapterGuide(projectId: string, chapterId: number): ChapterGuide | null {
  if (!chapterId) return null;
  return readJson<ChapterGuide | null>(chapterGuideKey(projectId, chapterId), null);
}
export function saveChapterGuide(projectId: string, guide: ChapterGuide) { writeValue(chapterGuideKey(projectId, guide.chapterId), JSON.stringify(guide)); }

export function readCreativeCharter(projectId: string) { return { ...defaultCreativeCharter, ...readJson<Partial<CreativeCharter>>(creativeCharterKey(projectId), {}) }; }
export function saveCreativeCharter(projectId: string, charter: CreativeCharter) { writeValue(creativeCharterKey(projectId), JSON.stringify(charter)); }

export function readChapterHistory(projectId: string, chapterId: number) {
  return deletedChapterIds(projectId).includes(chapterId) ? [] : readJson<ChapterVersion[]>(chapterHistoryKey(projectId, chapterId), []);
}
export function saveChapterVersion(projectId: string, version: ChapterVersion) {
  const next = [version, ...readChapterHistory(projectId, version.id)].slice(0, 30);
  writeValue(chapterHistoryKey(projectId, version.id), JSON.stringify(next));
}

export function readLibrary(projectId: string) { return readJson<LibraryItem[]>(libraryKey(projectId), []); }
export function saveLibrary(projectId: string, items: LibraryItem[]) { writeValue(libraryKey(projectId), JSON.stringify(items)); }
export function readSkills(projectId: string) { return readJson<WritingSkill[]>(skillsKey(projectId), []); }
export function saveSkills(projectId: string, skills: WritingSkill[]) { writeValue(skillsKey(projectId), JSON.stringify(skills)); }
export function readEditorPreferences(projectId: string) { return { ...defaultEditorPreferences, ...readJson<Partial<EditorPreferences>>(editorPreferencesKey(projectId), {}) }; }
export function saveEditorPreferences(projectId: string, preferences: EditorPreferences) { writeValue(editorPreferencesKey(projectId), JSON.stringify(preferences)); }
export function readActiveWritingSession(projectId: string) {
  const session = readJson<ActiveWritingSession | null>(activeWritingSessionKey(projectId), null);
  return session?.status === "running" ? { ...session, resumedAt: undefined, status: "paused" as const } : session;
}
export function saveActiveWritingSession(projectId: string, session: ActiveWritingSession | null) { if (session) writeValue(activeWritingSessionKey(projectId), JSON.stringify(session)); else removeValue(activeWritingSessionKey(projectId)); }
export function readWritingSessions(projectId: string) { return readJson<WritingSession[]>(writingSessionsKey(projectId), []); }
export function saveWritingSessions(projectId: string, sessions: WritingSession[]) { writeValue(writingSessionsKey(projectId), JSON.stringify(sessions.slice(0, 60))); }
export function readWorkshopRounds(projectId: string) {
  return readJson<WorkshopRound[]>(workshopRoundsKey(projectId), []).map((round) => ({ ...round, updatedAt: round.updatedAt || round.createdAt, status: round.status || "completed" }));
}
export function saveWorkshopRounds(projectId: string, rounds: WorkshopRound[]) { writeValue(workshopRoundsKey(projectId), JSON.stringify(rounds.slice(0, 12))); }

const serialHandoffKey = (projectId: string) => `inkstone.project.${projectId}.serial-handoff`;

export function readSerialHandoff(projectId: string) {
  return readJson<Partial<SerialHandoffState>>(serialHandoffKey(projectId), {});
}

export function saveSerialHandoff(projectId: string, state: SerialHandoffState) {
  const key = serialHandoffKey(projectId);
  const pending = saveQueuedEntry(key, state);
  const notify = () => handoffListeners.get(projectId)?.forEach((listener) => listener());
  notify();
  void pending.catch(notify);
  return pending;
}

export function subscribeSerialHandoff(projectId: string, listener: () => void) {
  const listeners = handoffListeners.get(projectId) ?? new Set();
  listeners.add(listener);
  handoffListeners.set(projectId, listeners);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) handoffListeners.delete(projectId);
  };
}

const writingPositionKey = (projectId: string) => `inkstone.project.${projectId}.writing-position`;

export function readWritingPosition(projectId: string) {
  return readJson<WritingPosition | null>(writingPositionKey(projectId), null);
}

export function saveWritingPosition(projectId: string, position: WritingPosition) {
  return saveQueuedEntry(writingPositionKey(projectId), position);
}

async function saveQueuedEntry(key: string, state: SerialHandoffState | WritingPosition | NovelProject[]) {
  const value = JSON.stringify(state);
  if (!nativeStoreActive) {
    localStorage.setItem(key, value);
    cache.set(key, value);
    return Promise.resolve();
  }
  // SQLite calls may complete out of order. Queue full snapshots for this work.
  const queue = queuedWrites.get(key) ?? { pending: Promise.resolve(), persisted: readValue(key) };
  cache.set(key, value);
  const pending = queue.pending
    .catch(() => undefined)
    .then(async () => {
      await writeNativeEntry(key, value);
      queue.persisted = value;
    });
  queue.pending = pending;
  queuedWrites.set(key, queue);
  void pending.then(() => {
    if (queue.pending === pending) queuedWrites.delete(key);
  }, () => {
    if (queue.pending !== pending) return;
    queuedWrites.delete(key);
    if (queue.persisted === null) cache.delete(key);
    else cache.set(key, queue.persisted);
  });
  return pending;
}
