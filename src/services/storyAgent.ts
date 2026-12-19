import { requestChatCompletion } from "./model";
import { versionEvidence } from "./versionText";
import type { ImpactTrigger, InboxCandidate, InboxChangeKind } from "../types/serialHandoff";
import type { CreativeCharter, ModelConfig, SavedChapter, StoryAnalysis, StoryBeat, StoryChange, StoryCharacter, StoryCheck, StoryEvidence, StoryMemory, StoryMemoryKind, StoryRelation } from "../types/story";

type AgentPayload = Omit<StoryAnalysis, "updatedAt" | "source" | "changes" | "decisions" | "dismissedCheckIds">;

const memoryKinds: StoryMemoryKind[] = ["character", "relationship", "setting", "timeline", "foreshadowing"];

function normalizeKey(value: string) { return value.trim().replace(/\s+/g, " ").toLowerCase(); }
function memoryId(kind: StoryMemoryKind, title: string) { return `memory:${kind}:${normalizeKey(title)}`; }

function evidenceFrom(chapterList: SavedChapter[], raw: unknown): StoryEvidence[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const value = entry as { chapterId?: unknown; excerpt?: unknown };
    const chapter = chapterList.find((item) => item.id === Number(value.chapterId));
    const excerpt = typeof value.excerpt === "string" ? value.excerpt.trim() : "";
    const evidence = chapter && versionEvidence(chapter, excerpt);
    return evidence ? [evidence] : [];
  }).slice(0, 3);
}

function sourceExcerpt(chapter?: SavedChapter): StoryEvidence[] {
  if (!chapter?.content.trim()) return [];
  const excerpt = chapter.content.trim().replace(/\s+/g, " ").slice(0, 110);
  return excerpt ? [{ chapterId: chapter.id, chapterTitle: chapter.title, excerpt }] : [];
}

function parseMemories(raw: unknown, chapterList: SavedChapter[], previous?: StoryAnalysis): StoryMemory[] {
  if (!Array.isArray(raw)) return [];
  const previousById = new Map((previous?.memories || []).map((memory) => [memory.id, memory]));
  return raw.flatMap((entry): StoryMemory[] => {
    if (!entry || typeof entry !== "object") return [];
    const memory = entry as { kind?: unknown; title?: unknown; detail?: unknown; evidence?: unknown };
    if (!memoryKinds.includes(memory.kind as StoryMemoryKind) || typeof memory.title !== "string" || typeof memory.detail !== "string") return [];
    const id = memoryId(memory.kind as StoryMemoryKind, memory.title);
    const existing = previousById.get(id);
    if (existing?.origin === "author") return [{ ...existing, updatedAt: existing.updatedAt }];
    return [{ id, kind: memory.kind as StoryMemoryKind, title: memory.title.trim(), detail: memory.detail.trim(), status: existing?.status || "pending", evidence: evidenceFrom(chapterList, memory.evidence), updatedAt: new Date().toISOString() }];
  }).filter((memory, index, list) => Boolean(memory.title && memory.detail) && list.findIndex((candidate) => candidate.id === memory.id) === index).slice(0, 30);
}

function parseChecks(raw: unknown, chapterList: SavedChapter[]): StoryCheck[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): StoryCheck[] => {
    if (!entry || typeof entry !== "object") return [];
    const check = entry as { severity?: unknown; title?: unknown; detail?: unknown; evidence?: unknown };
    if (!(["blocker", "attention", "suggestion"] as const).includes(check.severity as StoryCheck["severity"]) || typeof check.title !== "string" || typeof check.detail !== "string") return [];
    return [{ id: `check:${normalizeKey(check.title)}`, severity: check.severity as StoryCheck["severity"], title: check.title.trim(), detail: check.detail.trim(), evidence: evidenceFrom(chapterList, check.evidence) }];
  }).filter((check) => Boolean(check.title && check.detail)).slice(0, 8);
}

function deriveChanges(memories: StoryMemory[], checks: StoryCheck[], previous?: StoryAnalysis): StoryChange[] {
  const previousById = new Map((previous?.memories || []).map((memory) => [memory.id, memory]));
  const memoryChanges: StoryChange[] = [];
  memories.forEach((memory) => {
    const prior = previousById.get(memory.id);
    if (!prior) memoryChanges.push({ id: `change:added:${memory.id}`, type: "added", title: `新增${memory.title}`, detail: memory.detail, evidence: memory.evidence });
    else if (normalizeKey(prior.detail) !== normalizeKey(memory.detail)) memoryChanges.push({ id: `change:updated:${memory.id}`, type: "updated", title: `${memory.title}状态更新`, detail: memory.detail, evidence: memory.evidence });
  });
  const warnings: StoryChange[] = checks.map((check) => ({ id: `change:warning:${check.id}`, type: "warning", title: check.title, detail: check.detail, evidence: check.evidence }));
  return [...memoryChanges, ...warnings].slice(0, 8);
}

export function fallbackAnalysis(chapterList: SavedChapter[], previous?: StoryAnalysis): StoryAnalysis {
  const latest = chapterList[chapterList.length - 1];
  // Chinese prose cannot be safely treated as named entities with a short regex.
  // Until a model is configured, prefer an empty index over incorrect character facts.
  const names: string[] = [];
  const evidence = sourceExcerpt(latest);
  const retainedMemories = (previous?.memories || []).filter((memory) => memory.status === "confirmed" || memory.origin === "author");
  const memories: StoryMemory[] = retainedMemories.length ? retainedMemories : names.map((name) => ({ id: memoryId("character", name), kind: "character", title: name, detail: "已在保存内容中出现，等待模型识别角色与状态。", status: "pending", evidence, updatedAt: new Date().toISOString() }));
  const checks: StoryCheck[] = [{ id: "check:local-model", severity: "suggestion", title: "尚未进行语义检查", detail: "配置模型后，可根据已保存章节检查人物、时间线与设定一致性。", evidence: [] }];
  return {
    summary: latest ? `已保存「${latest.title}」。配置模型后，故事 Agent 会把已保存章节归纳为完整剧情摘要。` : "尚未保存章节。",
    beats: latest ? [{ title: latest.title, detail: `已保存 ${latest.content.replace(/\s/g, "").length.toLocaleString()} 字，等待语义整理。`, status: "done" }] : [],
    characters: names.map((name) => ({ name, role: "待模型识别", state: "已在保存内容中出现" })),
    relations: [],
    warnings: ["未配置模型，当前仅建立本地文本索引。"],
    memories,
    changes: retainedMemories.length ? [] : memories.map((memory) => ({ id: `change:added:${memory.id}`, type: "added" as const, title: `发现人物「${memory.title}」`, detail: memory.detail, evidence: memory.evidence })),
    checks,
    dismissedCheckIds: previous?.dismissedCheckIds || [],
    decisions: previous?.decisions || [],
    updatedAt: new Date().toISOString(),
    source: "local",
  };
}

function parseAgentAnalysis(raw: string, chapterList: SavedChapter[], previous?: StoryAnalysis): AgentPayload {
  const parsed = parseAgentJson(raw) as Partial<AgentPayload>;
  const memories = parseMemories(parsed.memories, chapterList, previous);
  const checks = parseChecks(parsed.checks, chapterList);
  return {
    summary: typeof parsed.summary === "string" ? parsed.summary : "模型未返回可用摘要。",
    beats: Array.isArray(parsed.beats) ? parsed.beats.filter((beat): beat is StoryBeat => Boolean(beat && typeof beat.title === "string" && typeof beat.detail === "string" && (beat.status === "done" || beat.status === "next"))) : [],
    characters: Array.isArray(parsed.characters) ? parsed.characters.filter((person): person is StoryCharacter => Boolean(person && typeof person.name === "string" && typeof person.role === "string" && typeof person.state === "string")) : [],
    relations: Array.isArray(parsed.relations) ? parsed.relations.filter((relation): relation is StoryRelation => Boolean(relation && typeof relation.from === "string" && typeof relation.to === "string" && typeof relation.label === "string")) : [],
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings.filter((warning): warning is string => typeof warning === "string") : [],
    memories,
    checks,
  };
}

function parseAgentJson(raw: string): unknown {
  return JSON.parse(raw.replace(/^```json\s*|^```|```$/gim, "").trim());
}

const inboxKinds: InboxChangeKind[] = [
  "fact-added", "state-changed", "foreshadowing-advanced", "foreshadowing-resolved", "conflict", "inference",
];

type RawInboxCandidate = {
  kind?: InboxChangeKind;
  memoryKind?: StoryMemoryKind;
  subject?: string;
  detail?: string;
  before?: string;
  after?: string;
};

export async function analyzeChapterChange(config: ModelConfig, current: SavedChapter, previous: SavedChapter | undefined, facts: StoryMemory[], openForeshadowing: string[], charter?: CreativeCharter): Promise<InboxCandidate[]> {
  const response = await requestChatCompletion(config, {
    temperature: 0.2,
    maxTokens: 2400,
    jsonResponse: true,
    charter,
    messages: [
      { role: "system", content: "比较同一小说章节的前后两次保存，只报告本次正文变化。首次保存作为新增。返回 JSON {changes:[{kind,memoryKind,subject,detail,before,after}]}。kind: fact-added|state-changed|foreshadowing-advanced|foreshadowing-resolved|conflict|inference。memoryKind: character|relationship|setting|timeline|foreshadowing。subject 是稳定名称（若匹配已确认记忆或伏笔则沿用名称），detail 说明变化并写出最新状态。before 和 after 必须逐字摘自对应版本，缺失时留空；更新应尽可能给出两版原句。推断必须单列。只报告有原文依据的变化。" },
      { role: "user", content: JSON.stringify({
        previous: previous?.content ?? null,
        current: current.content,
        facts: facts.map(({ kind, title, detail }) => ({ kind, title, detail })),
        openForeshadowing,
      }) },
    ],
  });
  const result = parseAgentJson(response) as { changes?: unknown } | null;
  if (!Array.isArray(result?.changes)) throw new Error("Invalid chapter change response");
  return result.changes.flatMap((entry): InboxCandidate[] => {
    if (!entry || typeof entry !== "object") return [];
    const change = entry as RawInboxCandidate;
    const { kind, memoryKind, subject, detail } = change;
    if (!kind || !inboxKinds.includes(kind) || !memoryKind || !memoryKinds.includes(memoryKind) ||
      typeof subject !== "string" || !subject.trim() || typeof detail !== "string" || !detail.trim()) return [];
    const before = previous && typeof change.before === "string" ? versionEvidence(previous, change.before) : undefined;
    const after = typeof change.after === "string" ? versionEvidence(current, change.after) : undefined;
    if (!after && (!before || kind === "fact-added" || kind === "foreshadowing-resolved" || kind === "foreshadowing-advanced")) return [];
    return [{ kind, memoryKind, subject: subject.trim(), detail: detail.trim(), before, after }];
  });
}

export async function analyzeChapterImpact(config: ModelConfig, chapter: SavedChapter, trigger: ImpactTrigger) {
  const response = await requestChatCompletion(config, {
    temperature: 0.2,
    maxTokens: 1000,
    jsonResponse: true,
    messages: [
      { role: "system", content: "检查较早章节的一项修改是否影响这段已保存的后续正文。只报告依赖旧事实、可能冲突或需要作者复查的具体句段。返回 JSON {hits:[{excerpt,detail}]}。excerpt 必须逐字摘自后续正文，detail 说明触发变化如何影响该句；没有关联时返回空数组。" },
      { role: "user", content: JSON.stringify({ trigger, chapter: chapter.content }) },
    ],
  });
  const result = parseAgentJson(response) as { hits?: unknown } | null;
  if (!Array.isArray(result?.hits)) throw new Error("Invalid chapter impact response");
  return result.hits.flatMap((entry): { evidence: NonNullable<ReturnType<typeof versionEvidence>>; detail: string }[] => {
    if (!entry || typeof entry.excerpt !== "string" || typeof entry.detail !== "string" || !entry.detail.trim()) return [];
    const evidence = versionEvidence(chapter, entry.excerpt);
    return evidence ? [{ evidence, detail: entry.detail.trim() }] : [];
  });
}

export async function analyzeSavedChapters(config: ModelConfig, chapterList: SavedChapter[], previous?: StoryAnalysis, charter?: CreativeCharter): Promise<StoryAnalysis> {
  if (!config.apiKey) return fallbackAnalysis(chapterList, previous);
  const corpus = chapterList.map((chapter) => `【第${chapter.id}章 ${chapter.title}】\n${chapter.content}`).join("\n\n");
  const content = await requestChatCompletion(config, {
    temperature: 0.25,
    maxTokens: 1800,
    jsonResponse: true,
    messages: [
      { role: "system", content: "你是长篇中文小说的故事编辑 Agent。只能根据提供的已保存章节做整理，不得编造。作者创作宪章仅可用于发现文本与既定写作边界的冲突，绝不能把宪章当作故事事实。返回 JSON：summary(string), beats([{title,detail,status:done|next}]), characters([{name,role,state}]), relations([{from,to,label}]), warnings(string[]), memories([{kind:character|relationship|setting|timeline|foreshadowing,title,detail,evidence:[{chapterId,excerpt}]}]), checks([{severity:blocker|attention|suggestion,title,detail,evidence:[{chapterId,excerpt}]}])。evidence.excerpt 必须逐字摘自对应章节，无法提供证据时不要输出该 memory 或 check。summary 简洁描述已发生剧情；next 仅在文本明确指向后续行动时使用。" },
      { role: "user", content: corpus },
    ],
    charter,
  });
  const parsed = parseAgentAnalysis(content, chapterList, previous);
  return { ...parsed, changes: deriveChanges(parsed.memories || [], parsed.checks || [], previous), dismissedCheckIds: previous?.dismissedCheckIds || [], decisions: previous?.decisions || [], updatedAt: new Date().toISOString(), source: "agent" };
}
