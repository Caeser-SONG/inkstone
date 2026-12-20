import type { StoryAnalysis } from "../types/story";
import type {
  AgentCharacterCandidate,
  AgentStorylineCandidate,
  CharacterGroup,
  MergeResult,
  PersonConflict,
  StorylineStatus,
  WorkCharacter,
  WorkStoryline,
} from "../types/workbench";

const characterFields = ["name", "role", "group", "line", "firstChapter", "storylines"] as const;
const storylineFields = ["name", "status", "characters", "nodes"] as const;

export const fieldLabels: Record<string, string> = {
  name: "名称",
  role: "身份标签",
  group: "分组",
  line: "一句话",
  firstChapter: "首次登场",
  storylines: "关联故事线",
  status: "状态",
  characters: "关联人物",
  nodes: "章节节点",
};

function normalizeName(value: string) {
  return String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function isBlank(value: unknown) {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function comparable(value: unknown): string {
  if (Array.isArray(value)) {
    return JSON.stringify(
      value.map((item) => (typeof item === "string" ? item.trim() : item)).slice().sort(),
    );
  }
  if (typeof value === "string") return value.trim();
  return JSON.stringify(value ?? null);
}

function displayValue(value: unknown) {
  if (Array.isArray(value)) return value.join("、");
  return String(value ?? "");
}

function isAuthorOwned(
  item: { authorEdited?: boolean; authorFields?: string[] },
  field: string,
) {
  if (item.authorFields?.includes(field)) return true;
  return Boolean(item.authorEdited && !item.authorFields?.length);
}

function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function conflictFor(
  entity: "character" | "storyline",
  item: { id: string; name: string },
  field: string,
  authorValue: unknown,
  agentValue: unknown,
): PersonConflict {
  const label = fieldLabels[field] || field;
  return {
    id: uid("conflict"),
    entity,
    entityId: item.id,
    name: item.name,
    field,
    authorValue: displayValue(authorValue),
    agentValue: displayValue(agentValue),
    message: `${entity === "character" ? "人物" : "故事线"}「${item.name}」的${label}已被作者改为「${displayValue(authorValue)}」，Agent 提取为「${displayValue(agentValue)}」，已保留作者版本。`,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Author edits always win. Agent output may only fill blank fields or add missing entries;
 * conflicting author-owned fields are kept as-is and reported as visible conflicts.
 */
export function mergeAgentCharacters(
  existingInput: WorkCharacter[],
  candidates: AgentCharacterCandidate[],
): MergeResult<WorkCharacter> {
  const items = existingInput.map((item) => ({
    ...item,
    storylines: Array.isArray(item.storylines) ? [...item.storylines] : [],
  }));
  const conflicts: PersonConflict[] = [];
  const added: WorkCharacter[] = [];
  const filled: { id: string; field: string }[] = [];
  for (const raw of candidates) {
    const candidate = { ...raw, name: String(raw.name || "").trim() };
    if (!candidate.name) continue;
    const match = items.find(
      (item) =>
        (candidate.id && item.id === candidate.id) ||
        normalizeName(item.name) === normalizeName(candidate.name),
    );
    if (!match) {
      const group: CharacterGroup =
        candidate.group === "main" || candidate.group === "support" || candidate.group === "mentioned"
          ? candidate.group
          : "support";
      const created: WorkCharacter = {
        id: candidate.id || uid("char-agent"),
        name: candidate.name,
        role: candidate.role ?? "",
        group,
        line: candidate.line ?? "",
        firstChapter: Number.isFinite(Number(candidate.firstChapter)) ? Number(candidate.firstChapter) : -1,
        storylines: Array.isArray(candidate.storylines) ? [...candidate.storylines] : [],
        authorEdited: false,
        authorFields: [],
        updatedAt: new Date().toISOString(),
      };
      items.push(created);
      added.push(created);
      continue;
    }
    let changed = false;
    for (const field of characterFields) {
      if (candidate[field] === undefined) continue;
      const agentValue = candidate[field];
      const currentValue = match[field];
      if (comparable(currentValue) === comparable(agentValue)) continue;
      if (isAuthorOwned(match, field)) {
        conflicts.push(conflictFor("character", match, field, currentValue, agentValue));
        continue;
      }
      if (isBlank(currentValue)) {
        (match as Record<string, unknown>)[field] = Array.isArray(agentValue)
          ? [...agentValue]
          : agentValue;
        filled.push({ id: match.id, field });
        changed = true;
      }
      // Non-blank fields that were not authored are still not overwritten by the Agent.
    }
    if (changed) match.updatedAt = new Date().toISOString();
  }
  return { items, conflicts, added, filled };
}

export function mergeAgentStorylines(
  existingInput: WorkStoryline[],
  candidates: AgentStorylineCandidate[],
): MergeResult<WorkStoryline> {
  const items = existingInput.map((item) => ({
    ...item,
    characters: Array.isArray(item.characters) ? [...item.characters] : [],
    nodes: Array.isArray(item.nodes) ? [...item.nodes] : [],
  }));
  const conflicts: PersonConflict[] = [];
  const added: WorkStoryline[] = [];
  const filled: { id: string; field: string }[] = [];
  for (const raw of candidates) {
    const candidate = { ...raw, name: String(raw.name || "").trim() };
    if (!candidate.name) continue;
    const match = items.find(
      (item) =>
        (candidate.id && item.id === candidate.id) ||
        normalizeName(item.name) === normalizeName(candidate.name),
    );
    if (!match) {
      const status: StorylineStatus =
        candidate.status === "active" || candidate.status === "pending" || candidate.status === "done"
          ? candidate.status
          : "active";
      const created: WorkStoryline = {
        id: candidate.id || uid("sl-agent"),
        name: candidate.name,
        status,
        characters: Array.isArray(candidate.characters) ? [...candidate.characters] : [],
        nodes: Array.isArray(candidate.nodes)
          ? Array.from(new Set(candidate.nodes.map(Number).filter(Number.isFinite))).sort((a, b) => a - b)
          : [],
        authorEdited: false,
        authorFields: [],
        updatedAt: new Date().toISOString(),
      };
      items.push(created);
      added.push(created);
      continue;
    }
    let changed = false;
    for (const field of storylineFields) {
      if (candidate[field] === undefined) continue;
      const agentValue = candidate[field];
      const currentValue = match[field];
      if (comparable(currentValue) === comparable(agentValue)) continue;
      if (isAuthorOwned(match, field)) {
        conflicts.push(conflictFor("storyline", match, field, currentValue, agentValue));
        continue;
      }
      if (isBlank(currentValue)) {
        (match as Record<string, unknown>)[field] = Array.isArray(agentValue)
          ? field === "nodes"
            ? Array.from(new Set(agentValue.map(Number).filter(Number.isFinite))).sort((a, b) => a - b)
            : [...agentValue]
          : agentValue;
        filled.push({ id: match.id, field });
        changed = true;
      }
    }
    if (changed) match.updatedAt = new Date().toISOString();
  }
  return { items, conflicts, added, filled };
}

/** Adapter from existing StoryAnalysis output to character candidates (no fabrication when absent). */
export function characterCandidatesFromStoryAnalysis(analysis: StoryAnalysis | null): AgentCharacterCandidate[] {
  if (!analysis?.characters?.length) return [];
  return analysis.characters
    .filter((person) => String(person.name || "").trim())
    .map((person) => ({
      name: person.name.trim(),
      role: person.role?.trim() || undefined,
      line: person.state?.trim() || undefined,
    }));
}

export function applyAuthorFields<T extends { authorFields?: string[]; authorEdited?: boolean }>(
  previous: T | undefined,
  next: T,
  changedFields: string[],
): T {
  const fields = new Set([...(previous?.authorFields || []), ...changedFields]);
  return {
    ...next,
    authorEdited: true,
    authorFields: Array.from(fields),
  };
}
