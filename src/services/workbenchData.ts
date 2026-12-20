import type { NovelProject, StoryAnalysis, WritingSession } from "../types/story";
import type {
  AgentCharacterCandidate,
  AgentStorylineCandidate,
  PersonConflict,
  TypographyFont,
  TypographyLineHeight,
  TypographySettings,
  WorkCharacter,
  WorkStoryline,
  WritingSettings,
} from "../types/workbench";
import {
  characterCandidatesFromStoryAnalysis,
  mergeAgentCharacters,
  mergeAgentStorylines,
} from "./authorPriority";
import {
  hasProjectEntry,
  readProjectEntry,
  writeProjectEntry,
} from "./storage";
import { ensureSeedVersions } from "./versionService";

export const defaultTypographySettings: TypographySettings = {
  charsPerLine: 38,
  fontSize: 18,
  lineHeight: "body",
  fontFamily: "system",
};

const typographyFonts: TypographyFont[] = ["system", "songti", "heiti", "kaiti"];
const typographyLineHeights: TypographyLineHeight[] = ["compact", "body", "relaxed"];

export function normalizeTypographySettings(input?: Partial<TypographySettings> | null): TypographySettings {
  const chars = Math.round(Number(input?.charsPerLine));
  const fontSize = Math.round(Number(input?.fontSize));
  return {
    charsPerLine: Number.isFinite(chars) ? Math.max(30, Math.min(80, chars)) : defaultTypographySettings.charsPerLine,
    fontSize: Number.isFinite(fontSize) ? Math.max(15, Math.min(20, fontSize)) : defaultTypographySettings.fontSize,
    lineHeight: typographyLineHeights.includes(input?.lineHeight as TypographyLineHeight)
      ? (input?.lineHeight as TypographyLineHeight)
      : defaultTypographySettings.lineHeight,
    fontFamily: typographyFonts.includes(input?.fontFamily as TypographyFont)
      ? (input?.fontFamily as TypographyFont)
      : defaultTypographySettings.fontFamily,
  };
}

export function readTypographySettings(projectId: string): TypographySettings {
  return normalizeTypographySettings(readProjectEntry<Partial<TypographySettings>>(projectId, "typography", {}));
}

export function saveTypographySettings(projectId: string, settings: TypographySettings) {
  writeProjectEntry(projectId, "typography", normalizeTypographySettings(settings));
}

export const defaultWritingSettings: WritingSettings = {
  autoSave: true,
  focusHideOverlays: true,
  autoRecap: true,
};

const seedCharacters: Record<string, WorkCharacter[]> = {
  "last-elevator": [
    { id: "c-xiawen", name: "夏闻", role: "主角", group: "main", line: "便利店夜班店员，收到一串红绳钥匙后回到旧商场，寻找父亲失踪的真相。", firstChapter: 0, storylines: ["sl-father", "sl-elevator", "sl-keys"] },
    { id: "c-father", name: "父亲（夏师傅）", role: "关键人物 · 已失踪", group: "main", line: "生前在旧商场检修电梯，二〇一四年顶夜班后失踪，停运通知上的字迹出自他手。", firstChapter: 0, storylines: ["sl-father", "sl-elevator"] },
    { id: "c-boy", name: "拎摄影包的男孩", role: "关键同伴", group: "main", line: "自称进城拍证件照，包里藏着父亲的工作证，鞋尖还沾着水草。", firstChapter: 1, storylines: ["sl-elevator", "sl-boy"] },
    { id: "c-mother", name: "母亲", role: "被提及", group: "mentioned", line: "名字被垫着纸描在值班簿的签字页背面，至今没有正面出场。", firstChapter: 3, storylines: ["sl-father"] },
    { id: "c-clerk", name: "便利店新人", role: "配角", group: "support", line: "在便利店与夏闻交班，交班时多出了三块七找零。", firstChapter: 0, storylines: [] },
  ],
  "rooftop-library": [
    { id: "c-liangyu", name: "梁予", role: "主角", group: "main", line: "暴雨后在顶楼排水口捡到一本借书簿，循着被水泡过的维修图寻找水声的来源。", firstChapter: 0, storylines: ["sl-book", "sl-water"] },
    { id: "c-uniform", name: "穿学校制服的人", role: "配角", group: "support", line: "把雨伞塞进快递柜第九格，说钥匙在借书簿的封底。", firstChapter: 1, storylines: ["sl-book"] },
    { id: "c-mounter", name: "装裱店师傅", role: "配角", group: "support", line: "用热风卷开借书簿封底，露出夹层里的一张窗户照片。", firstChapter: 1, storylines: [] },
  ],
};

const seedStorylines: Record<string, WorkStoryline[]> = {
  "last-elevator": [
    { id: "sl-father", name: "父亲失踪与三块七小票", status: "active", characters: ["c-xiawen", "c-father", "c-mother"], nodes: [0, 2, 3, 4] },
    { id: "sl-elevator", name: "七楼的夜班电梯", status: "pending", characters: ["c-xiawen", "c-father", "c-boy"], nodes: [1, 2, 3, 4] },
    { id: "sl-keys", name: "红绳钥匙与未领取失物", status: "pending", characters: ["c-xiawen", "c-boy"], nodes: [0, 4] },
    { id: "sl-boy", name: "摄影包男孩的身份", status: "active", characters: ["c-boy", "c-father"], nodes: [1, 3, 4] },
  ],
  "rooftop-library": [
    { id: "sl-book", name: "借书簿与第九格钥匙", status: "active", characters: ["c-liangyu", "c-uniform"], nodes: [0, 1] },
    { id: "sl-water", name: "暖气管里的水声", status: "pending", characters: ["c-liangyu"], nodes: [0, 1] },
  ],
};

export function seedSessionsFor(projectId: string): WritingSession[] {
  if (projectId !== "last-elevator") return [];
  const now = Date.now();
  const record = (
    id: string,
    ageMs: number,
    chapterIndex: number,
    seconds: number,
    delta: number,
  ): WritingSession => ({
    id,
    chapterId: chapterIndex + 1,
    startedAt: new Date(now - ageMs - seconds * 1000).toISOString(),
    endedAt: new Date(now - ageMs).toISOString(),
    startWordCount: Math.max(0, 2000 - delta),
    endWordCount: 2000,
    activeSeconds: seconds,
    delta,
  });
  return [
    record("s-seed-1", 3 * 3600_000, 3, 42 * 60, 486),
    record("s-seed-2", 26 * 3600_000, 2, 78 * 60, 1204),
    record("s-seed-3", 50 * 3600_000, 2, 31 * 60, 365),
    record("s-seed-4", 76 * 3600_000, 1, 55 * 60, 842),
  ];
}

export function weekBaseFor(projectId: string): { today: number; days: number[] } {
  if (projectId === "last-elevator") return { today: 1180, days: [820, 1560, 430, 0, 2140, 980] };
  if (projectId === "rooftop-library") return { today: 420, days: [0, 520, 310, 0, 760, 420] };
  return { today: 0, days: [0, 0, 0, 0, 0, 0] };
}

export function readCharacters(projectId: string): WorkCharacter[] {
  return readProjectEntry<WorkCharacter[]>(projectId, "characters", []);
}
export function saveCharacters(projectId: string, characters: WorkCharacter[]) {
  writeProjectEntry(projectId, "characters", characters);
}

export function readStorylines(projectId: string): WorkStoryline[] {
  return readProjectEntry<WorkStoryline[]>(projectId, "storylines", []);
}
export function saveStorylines(projectId: string, storylines: WorkStoryline[]) {
  writeProjectEntry(projectId, "storylines", storylines);
}

export function readWritingSettings(projectId: string): WritingSettings {
  return {
    ...defaultWritingSettings,
    ...readProjectEntry<Partial<WritingSettings>>(projectId, "settings", {}),
  };
}
export function saveWritingSettings(projectId: string, settings: WritingSettings) {
  writeProjectEntry(projectId, "settings", settings);
}

export function readCharacterConflicts(projectId: string): PersonConflict[] {
  return readProjectEntry<PersonConflict[]>(projectId, "character-conflicts", []);
}
export function saveCharacterConflicts(projectId: string, conflicts: PersonConflict[]) {
  writeProjectEntry(projectId, "character-conflicts", conflicts);
}
export function appendCharacterConflicts(projectId: string, conflicts: PersonConflict[]) {
  if (!conflicts.length) return;
  const existing = readCharacterConflicts(projectId);
  saveCharacterConflicts(projectId, [...existing, ...conflicts].slice(-30));
}
export function clearCharacterConflicts(projectId: string) {
  saveCharacterConflicts(projectId, []);
}

export function readStorylineConflicts(projectId: string): PersonConflict[] {
  return readProjectEntry<PersonConflict[]>(projectId, "storyline-conflicts", []);
}
export function saveStorylineConflicts(projectId: string, conflicts: PersonConflict[]) {
  writeProjectEntry(projectId, "storyline-conflicts", conflicts);
}
export function appendStorylineConflicts(projectId: string, conflicts: PersonConflict[]) {
  if (!conflicts.length) return;
  const existing = readStorylineConflicts(projectId);
  saveStorylineConflicts(projectId, [...existing, ...conflicts].slice(-30));
}
export function clearStorylineConflicts(projectId: string) {
  saveStorylineConflicts(projectId, []);
}

/** Seeds workbench data for a work when its keys do not exist yet. */
export function ensureWorkbenchSeeds(
  project: NovelProject,
  chapterContent: (chapterId: number) => string,
) {
  const id = project.id;
  if (!hasProjectEntry(id, "characters")) {
    saveCharacters(id, JSON.parse(JSON.stringify(seedCharacters[id] || [])));
  }
  if (!hasProjectEntry(id, "storylines")) {
    saveStorylines(id, JSON.parse(JSON.stringify(seedStorylines[id] || [])));
  }
  if (!hasProjectEntry(id, "settings")) saveWritingSettings(id, defaultWritingSettings);
  if (!hasProjectEntry(id, "writing-sessions")) {
    writeProjectEntry(id, "writing-sessions", seedSessionsFor(id));
  }
  if (!hasProjectEntry(id, "library")) writeProjectEntry(id, "library", []);
  ensureSeedVersions(project, chapterContent);
}

/** Initializes all document-level keys for a newly created/imported work. */
export function initNewWorkData(projectId: string) {
  writeProjectEntry(projectId, "characters", []);
  writeProjectEntry(projectId, "storylines", []);
  writeProjectEntry(projectId, "settings", defaultWritingSettings);
  writeProjectEntry(projectId, "writing-sessions", []);
  writeProjectEntry(projectId, "character-conflicts", []);
  writeProjectEntry(projectId, "storyline-conflicts", []);
}

/** Clear adapter entry: Agent character candidates merge with author priority and persist conflicts. */
export function applyAgentCharacterCandidates(projectId: string, candidates: AgentCharacterCandidate[]) {
  const existing = readCharacters(projectId);
  const result = mergeAgentCharacters(existing, candidates);
  saveCharacters(projectId, result.items);
  appendCharacterConflicts(projectId, result.conflicts);
  return result;
}

/** Clear adapter entry for storylines. */
export function applyAgentStorylineCandidates(projectId: string, candidates: AgentStorylineCandidate[]) {
  const existing = readStorylines(projectId);
  const result = mergeAgentStorylines(existing, candidates);
  saveStorylines(projectId, result.items);
  appendStorylineConflicts(projectId, result.conflicts);
  return result;
}

/** Adapter from existing story analysis output into author-priority character merge. */
export function applyStoryAnalysisPeople(projectId: string, analysis: StoryAnalysis | null) {
  return applyAgentCharacterCandidates(projectId, characterCandidatesFromStoryAnalysis(analysis));
}
