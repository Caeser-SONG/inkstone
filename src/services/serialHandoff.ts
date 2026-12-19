import type { Chapter, CreativeCharter, ModelConfig, NovelProject, SavedChapter } from "../types/story";
import type {
  ChapterRange, Foreshadowing, ImpactTrigger, InboxCandidate, InboxChange, IntentionalChange,
  RevisionImpact, SaveReport, SerialHandoffState, VersionEvidence, WritingPosition,
} from "../types/serialHandoff";
import {
  readChapterGuide, readChapterHistory, readSavedChapters, readSerialHandoff, readWritingPosition,
  saveSerialHandoff, saveWritingPosition,
} from "./storage";
import { analyzeChapterChange, analyzeChapterImpact } from "./storyAgent";
import { confirmedStoryFacts, factKey, normalizeStoryTerm as normalized } from "./storyFacts";
import { diffSavedText, versionEvidence } from "./versionText";

const decisionKey = (trigger: ImpactTrigger) => JSON.stringify([normalized(trigger.subject), normalized(trigger.detail)]);
const reportKey = (chapter: SavedChapter) => JSON.stringify([chapter.id, chapter.savedAt]);
const now = () => new Date().toISOString();

function upsert<T>(items: T[], value: T, key: (item: T) => string) {
  const id = key(value);
  return [value, ...items.filter((item) => key(item) !== id)];
}

function stateFor(projectId: string): SerialHandoffState {
  return { reports: [], facts: [], decisions: [], recaps: {}, foreshadowing: [], impacts: [], tasks: [], ...readSerialHandoff(projectId) };
}

export { saveWritingPosition };
export { subscribeSerialHandoff } from "./storage";
export { confirmedStoryFacts, intentionalStoryChanges } from "./storyFacts";
export { diffSavedText, versionEvidence } from "./versionText";

export function restoreWritingPosition(projectId: string, chapters: Chapter[], chapterText: (id: number) => string, maxScrollTop = Infinity): WritingPosition | null {
  const saved = readWritingPosition(projectId);
  if (!saved || !chapters.some((chapter) => chapter.id === saved.chapterId)) return null;
  const cursorOffset = Number.isFinite(saved.cursorOffset) ? Math.trunc(saved.cursorOffset) : 0;
  const scrollTop = Number.isFinite(saved.scrollTop) ? saved.scrollTop : 0;
  const text = chapterText(saved.chapterId);
  const offset = Math.max(0, Math.min(text.length, cursorOffset));
  const next = text.charCodeAt(offset);
  const safeOffset = next >= 0xdc00 && next <= 0xdfff && offset > 0 ? offset - 1 : offset;
  const hasRange = Number.isFinite(saved.selectionEnd) && saved.selectionEnd !== saved.cursorOffset;
  const endOffset = hasRange ? Math.max(0, Math.min(text.length, Math.trunc(saved.selectionEnd as number))) : safeOffset;
  return {
    chapterId: saved.chapterId,
    cursorOffset: safeOffset,
    scrollTop: Math.max(0, Math.min(Number.isNaN(maxScrollTop) ? Infinity : maxScrollTop, scrollTop)),
    ...(hasRange ? { selectionEnd: Math.max(safeOffset, endOffset) } : {}),
  };
}

/** The original excerpt stays available in the evidence after history retention expires. */
export function readEvidenceVersion(projectId: string, evidence: VersionEvidence) {
  const { chapterId, savedAt } = evidence;
  const current = readSavedChapters(projectId).find((chapter) => chapter.id === chapterId && chapter.savedAt === savedAt);
  return current ?? readChapterHistory(projectId, chapterId).find((version) => version.savedAt === savedAt);
}

export function saveRecap(projectId: string, chapterId: number, recap: string) {
  const state = stateFor(projectId);
  state.recaps[chapterId] = recap;
  return saveSerialHandoff(projectId, state);
}

export function readWritingHandoff(project: NovelProject, chapterId: number, draft = "") {
  const position = project.chapters.findIndex((chapter) => chapter.id === chapterId);
  const saved = readSavedChapters(project.id);
  const previous = position > 0 ? saved.find((chapter) => chapter.id === project.chapters[position - 1].id) : undefined;
  const ending = previous?.content.trimEnd().slice(-360);
  const due = listForeshadowing(project, { status: "open", chapterId });
  const text = normalized(`${project.chapters[position]?.title ?? ""}\n${draft || saved.find((chapter) => chapter.id === chapterId)?.content || ""}`);
  const earlier = new Set(project.chapters.slice(0, Math.max(0, position)).map((chapter) => chapter.id));
  const relevantFacts = confirmedStoryFacts(project.id).map((fact) => ({
    fact,
    score: (text.includes(normalized(fact.title)) ? 3 : 0) +
      (due.some((thread) => normalized(thread.title) === normalized(fact.title)) ? 3 : 0) +
      (previous && fact.evidence.some((evidence) => evidence.chapterId === previous.id) ? 1 : 0),
  })).filter(({ fact, score }) => score > 0 && fact.evidence.some((evidence) => earlier.has(evidence.chapterId) || evidence.chapterId === chapterId))
    .sort((a, b) => b.score - a.score || b.fact.updatedAt.localeCompare(a.fact.updatedAt))
    .slice(0, 3).map(({ fact }) => fact);
  return {
    previousEnding: previous && ending ? versionEvidence(previous, ending, previous.content.trimEnd().length - ending.length) : undefined,
    goal: readChapterGuide(project.id, chapterId)?.goal ?? "",
    recap: stateFor(project.id).recaps[chapterId],
    facts: relevantFacts,
    dueForeshadowing: due,
  };
}

const activeAnalyses = new Map<string, Promise<void>>();
const jobKey = (projectId: string, reportId: string) => JSON.stringify([projectId, reportId]);

/** Newest first, with each report retained under its own saved version. */
export function listSaveReports(projectId: string, chapterId?: number): SaveReport[] {
  return stateFor(projectId).reports
    .filter((report) => chapterId === undefined || report.chapterId === chapterId)
    .map((report) => report.analysis === "pending" && !activeAnalyses.has(jobKey(projectId, report.id))
      ? { ...report, analysis: "not-run" } : report);
}

export async function recordChapterSave(projectId: string, previous: SavedChapter | undefined, current: SavedChapter) {
  if (previous && previous.id !== current.id) throw new Error("Save versions must belong to the same chapter");
  const state = stateFor(projectId);
  const id = reportKey(current);
  const existing = state.reports.find((report) => report.id === id);
  if (existing) return existing;
  const report: SaveReport = {
    id, chapterId: current.id, savedAt: current.savedAt, previousSavedAt: previous?.savedAt,
    textChanges: diffSavedText(previous, current), analysis: "not-run", changes: [],
  };
  state.reports = [report, ...state.reports].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  await saveSerialHandoff(projectId, state);
  return report;
}

function isIntentional(decisions: IntentionalChange[], trigger: ImpactTrigger) {
  return decisions.some((decision) => decision.key === decisionKey(trigger) ||
    (normalized(decision.subject) === normalized(trigger.subject) && decision.evidence.some((evidence) =>
      [trigger.before, trigger.after].some((source) => source?.chapterId === evidence.chapterId &&
        normalized(source.excerpt) === normalized(evidence.excerpt)))));
}

function touchesChange(candidate: InboxCandidate, report: SaveReport) {
  const overlaps = (a?: VersionEvidence, b?: VersionEvidence) =>
    Boolean(a && b && a.offset < b.offset + b.excerpt.length && b.offset < a.offset + a.excerpt.length);
  return report.textChanges.some((change) => overlaps(candidate.before, change.before) || overlaps(candidate.after, change.after));
}

export type ChangeExtractionInput = {
  projectId: string;
  previous?: SavedChapter;
  current: SavedChapter;
  facts: ReturnType<typeof confirmedStoryFacts>;
  openForeshadowing: string[];
  config: ModelConfig;
  charter?: CreativeCharter;
};

export type ChapterChangeExtractor = (input: ChangeExtractionInput) => Promise<InboxCandidate[]>;

/**
 * Deterministic local extractor used as a demonstrable fallback when no model is configured.
 * It is derived from the actual saved-text diff and never pretends to be a model call.
 */
export function extractLocalChangeCandidates(previous: SavedChapter | undefined, current: SavedChapter): InboxCandidate[] {
  const textChanges = diffSavedText(previous, current);
  const candidates: InboxCandidate[] = [];
  for (const change of textChanges.slice(0, 5)) {
    const source = change.after ?? change.before;
    if (!source) continue;
    const excerpt = source.excerpt.slice(0, 72).trim();
    if (!excerpt) continue;
    const compact = excerpt.replace(/\s+/g, " ");
    const action = change.kind === "added" ? "新增" : change.kind === "deleted" ? "删去" : "修改";
    const subject = `${action}：${Array.from(compact).slice(0, 12).join("")}`;
    const detail = `正文${action}片段：「${compact}」`;
    const shortened = { ...source, excerpt };
    candidates.push({
      kind: change.kind === "added" ? "fact-added" : "state-changed",
      memoryKind: "timeline",
      subject,
      detail,
      ...(change.before ? { before: change.before } : {}),
      ...(change.after ? { after: shortened } : {}),
    });
  }
  return candidates;
}

export function defaultChapterChangeExtractor(input: ChangeExtractionInput): Promise<InboxCandidate[]> {
  if (input.config.apiKey.trim()) {
    return analyzeChapterChange(input.config, input.current, input.previous, input.facts, input.openForeshadowing, input.charter);
  }
  return Promise.resolve(extractLocalChangeCandidates(input.previous, input.current));
}

export function analyzeSaveReport(
  projectId: string,
  previous: SavedChapter | undefined,
  current: SavedChapter,
  config: ModelConfig,
  charter?: CreativeCharter,
  extractor: ChapterChangeExtractor = defaultChapterChangeExtractor,
  extractorKind?: SaveReport["extractor"],
): Promise<void> {
  const id = reportKey(current);
  const key = jobKey(projectId, id);
  const running = activeAnalyses.get(key);
  if (running) return running;
  const report = stateFor(projectId).reports.find((item) => item.id === id);
  if (!report || report.analysis === "complete") return Promise.resolve();
  if ((previous && previous.id !== current.id) || previous?.savedAt !== report.previousSavedAt) {
    return Promise.reject(new Error("Analysis requires the original pair of saved versions"));
  }
  const resolvedKind = extractorKind ?? (config.apiKey.trim() ? "model" : "local-demo");
  const update = (analysis: SaveReport["analysis"], candidates: InboxCandidate[] = []) => {
    const state = stateFor(projectId);
    const changes = new Map<string, InboxChange>();
    const decisions = state.decisions.filter((decision) => "reportId" in decision.source);
    for (const change of candidates) {
      if (!touchesChange(change, report)) continue;
      if (change.kind === "conflict" && isIntentional(decisions, change)) continue;
      const changeId = JSON.stringify([id, change.kind, factKey(change.memoryKind, change.subject), normalized(change.detail)]);
      if (!changes.has(changeId)) changes.set(changeId, { ...change, id: changeId, status: "pending" });
    }
    state.reports = state.reports.map((item) => item.id === id
      ? { ...item, analysis, changes: analysis === "complete" ? (report.textChanges.length ? [...changes.values()] : []) : item.changes, ...(analysis === "complete" ? { extractor: resolvedKind } : {}) }
      : item);
    return saveSerialHandoff(projectId, state);
  };
  const task = Promise.resolve().then(async () => {
    if (!report.textChanges.length) {
      await update("complete", []);
      return;
    }
    await update("pending");
    let changes: InboxCandidate[];
    try {
      changes = await extractor({
        projectId,
        previous,
        current,
        facts: confirmedStoryFacts(projectId),
        openForeshadowing: stateFor(projectId).foreshadowing.filter((item) => item.status === "open").map((item) => item.title),
        config,
        charter,
      });
    } catch {
      await update("failed");
      return;
    }
    await update("complete", changes);
  }).finally(() => activeAnalyses.delete(key));
  activeAnalyses.set(key, task);
  return task;
}

type InboxAction =
  | { type: "confirm"; subject?: string; detail?: string }
  | { type: "ignore" }
  | { type: "intentional"; detail?: string };

export async function resolveInboxChange(projectId: string, reportId: string, changeId: string, action: InboxAction) {
  const state = stateFor(projectId);
  const report = state.reports.find((item) => item.id === reportId);
  const change = report?.changes.find((item) => item.id === changeId);
  if (!report || !change || change.status !== "pending") return;
  const subject = (action.type === "confirm" ? action.subject?.trim() : undefined) || change.subject;
  const detail = (action.type === "ignore" ? undefined : action.detail?.trim()) || change.detail;
  const evidence = [change.after, change.before].filter((item): item is VersionEvidence => Boolean(item));
  if (action.type === "confirm") {
    const originalId = factKey(change.memoryKind, change.subject);
    const editedId = factKey(change.memoryKind, subject);
    const existing = state.facts.find((fact) => [fact.id, factKey(fact.kind, fact.title)].some((key) => key === editedId || key === originalId));
    if (!existing || existing.sourceSavedAt <= report.savedAt) {
      state.facts = upsert(state.facts, {
        id: existing?.id ?? originalId, kind: change.memoryKind, title: subject, detail, evidence, status: "confirmed", origin: "author",
        updatedAt: now(), reportId, sourceSavedAt: report.savedAt,
      }, (fact) => fact.id);
    }
    if (change.after && (change.kind === "foreshadowing-advanced" || change.kind === "foreshadowing-resolved" || change.memoryKind === "foreshadowing")) {
      const thread = state.foreshadowing.find((item) => normalized(item.title) === normalized(change.subject) ||
        normalized(item.title) === normalized(subject));
      const resolved = change.kind === "foreshadowing-resolved";
      if (!thread || thread.latestMention.savedAt <= change.after.savedAt) {
        state.foreshadowing = upsert(state.foreshadowing, {
          id: thread?.id ?? crypto.randomUUID(), title: subject, planted: thread?.planted ?? change.before ?? change.after,
          expected: thread?.expected, latestMention: change.after, payoff: resolved ? change.after : thread?.payoff,
          status: resolved ? "resolved" : thread?.status ?? "open",
        }, (item) => item.id);
      }
    }
  } else if (action.type === "intentional") {
    if (change.kind !== "conflict") throw new Error("Intentional changes require a conflict");
    state.decisions = upsert(state.decisions, {
      id: changeId, key: decisionKey(change), subject, detail, evidence,
      source: { reportId, changeId }, createdAt: now(),
    }, (item) => item.id);
  }
  const status = action.type === "confirm" ? "confirmed" : action.type === "ignore" ? "ignored" : "intentional";
  state.reports = state.reports.map((item) => item.id !== reportId ? item : {
    ...item, changes: item.changes.map((entry) => entry.id !== changeId ? entry : { ...entry, status, resolution: { subject, detail } }),
  });
  await saveSerialHandoff(projectId, state);
}

function rangeIndices(project: NovelProject, range: ChapterRange) {
  return [project.chapters.findIndex((chapter) => chapter.id === range.startChapterId),
    project.chapters.findIndex((chapter) => chapter.id === range.endChapterId)];
}

export function listForeshadowing(project: NovelProject, filter: { status?: Foreshadowing["status"]; chapterId?: number; range?: ChapterRange } = {}) {
  const chapterRange = filter.chapterId === undefined ? undefined : { startChapterId: filter.chapterId, endChapterId: filter.chapterId };
  const range = filter.range ?? chapterRange;
  const [from, to] = range ? rangeIndices(project, range) : [-1, -1];
  return stateFor(project.id).foreshadowing.filter((thread) => {
    if (filter.status && thread.status !== filter.status) return false;
    if (!range) return true;
    if (!thread.expected || from < 0 || to < from) return false;
    const [start, end] = rangeIndices(project, thread.expected);
    return start >= 0 && end >= start && start <= to && end >= from;
  });
}

export async function saveForeshadowing(project: NovelProject, draft: Omit<Foreshadowing, "id"> & { id?: string }) {
  const title = draft.title.trim();
  if (!title) throw new Error("Foreshadowing requires a title");
  if (draft.expected) {
    const [from, to] = rangeIndices(project, draft.expected);
    if (from < 0 || to < from) throw new Error("Invalid foreshadowing chapter range");
  }
  if (draft.status === "resolved" && !draft.payoff) throw new Error("Resolved foreshadowing requires payoff evidence");
  const state = stateFor(project.id);
  const thread = { ...draft, id: draft.id ?? crypto.randomUUID(), title };
  state.foreshadowing = upsert(state.foreshadowing, thread, (item) => item.id);
  await saveSerialHandoff(project.id, state);
  return thread;
}

function localImpactMatches(chapter: SavedChapter, trigger: ImpactTrigger) {
  const terms = [trigger.subject, trigger.before?.excerpt ?? ""].map(normalized).filter(Boolean);
  return Array.from(chapter.content.matchAll(/[^。！？!?；;\n]+[。！？!?；;]?/g)).flatMap((match) => {
    const evidence = versionEvidence(chapter, match[0], match.index);
    return evidence && terms.some((term) => normalized(match[0]).includes(term)) ? [evidence] : [];
  });
}

const impactDecisionKey = (impact: RevisionImpact) =>
  JSON.stringify([decisionKey(impact.trigger), impact.evidence.chapterId, normalized(impact.evidence.excerpt)]);

export async function previewRevisionImpact(project: NovelProject, sourceChapterId: number, trigger: ImpactTrigger, config?: ModelConfig) {
  const index = project.chapters.findIndex((chapter) => chapter.id === sourceChapterId);
  if (index < 0 || (!trigger.before && !trigger.after) ||
    [trigger.before, trigger.after].some((evidence) => evidence && evidence.chapterId !== sourceChapterId)) {
    throw new Error("Revision preview requires evidence from the source chapter");
  }
  const saved = new Map(readSavedChapters(project.id).map((chapter) => [chapter.id, chapter]));
  const later = project.chapters.slice(index + 1).flatMap((chapter) => {
    const version = saved.get(chapter.id);
    return version ? [version] : [];
  });
  const impacts: RevisionImpact[] = [];
  const failedChapterIds: number[] = [];
  for (const chapter of later) {
    const add = (evidence: VersionEvidence, detail: string, source: RevisionImpact["source"]) => {
      const id = JSON.stringify([decisionKey(trigger), sourceChapterId, trigger.before?.savedAt, trigger.after?.savedAt,
        evidence.chapterId, evidence.savedAt, evidence.offset, evidence.excerpt.length]);
      if (!impacts.some((item) => item.id === id)) impacts.push({ id, trigger, evidence, detail, source });
    };
    if (config?.apiKey.trim()) {
      try {
        const hits = await analyzeChapterImpact(config, chapter, trigger);
        hits.forEach(({ evidence, detail }) => add(evidence, detail, "model"));
        continue;
      } catch {
        failedChapterIds.push(chapter.id);
      }
    }
    localImpactMatches(chapter, trigger).forEach((evidence) => add(evidence, "", "text-match"));
  }
  const state = stateFor(project.id);
  const intentionallyChanged = isIntentional(state.decisions.filter((decision) => "reportId" in decision.source), trigger);
  const decisionKeys = new Set(state.decisions.map((decision) => decision.key));
  const visible = intentionallyChanged ? [] : impacts.filter((impact) => !decisionKeys.has(impactDecisionKey(impact)));
  if (visible.length) {
    const ids = new Set(visible.map((impact) => impact.id));
    state.impacts = [...visible, ...state.impacts.filter((impact) => !ids.has(impact.id))];
    await saveSerialHandoff(project.id, state);
  }
  return { impacts: visible, failedChapterIds };
}

export function readRevisionWork(projectId: string) {
  const { impacts, tasks, decisions } = stateFor(projectId);
  return { impacts, tasks, decisions: decisions.filter((decision) => "impactId" in decision.source) };
}

export async function updateRevisionTask(projectId: string, impactId: string, status: "open" | "completed") {
  const state = stateFor(projectId);
  const impact = state.impacts.find((item) => item.id === impactId);
  if (!impact) throw new Error("Unknown revision impact");
  const createdAt = state.tasks.find((task) => task.impact.id === impactId)?.createdAt ?? now();
  state.tasks = upsert(state.tasks, { impact, status, createdAt }, (task) => task.impact.id);
  await saveSerialHandoff(projectId, state);
}

export async function markImpactIntentional(projectId: string, impactId: string, detail?: string) {
  const state = stateFor(projectId);
  const impact = state.impacts.find((item) => item.id === impactId);
  if (!impact) throw new Error("Unknown revision impact");
  state.decisions = upsert(state.decisions, {
    id: impact.id, key: impactDecisionKey(impact), subject: impact.trigger.subject, detail: detail?.trim() || impact.detail || impact.trigger.detail,
    evidence: [impact.evidence, ...[impact.trigger.before, impact.trigger.after].filter((item): item is VersionEvidence => Boolean(item))],
    source: { impactId }, createdAt: now(),
  }, (item) => item.id);
  await saveSerialHandoff(projectId, state);
}
