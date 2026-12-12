import type { StoryMemory } from "../types/story";
import { readSerialHandoff, readStoryAnalysis } from "./storage";

export function normalizeStoryTerm(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function factKey(kind: StoryMemory["kind"], subject: string) {
  return JSON.stringify([kind, normalizeStoryTerm(subject)]);
}

export function confirmedStoryFacts(projectId: string) {
  const formal = readSerialHandoff(projectId).facts ?? [];
  const formalKeys = new Set(formal.flatMap((fact) => [fact.id, factKey(fact.kind, fact.title)]));
  const legacy = readStoryAnalysis(projectId)?.memories ?? [];
  return [...formal, ...legacy.filter((fact) => fact.status === "confirmed" && !formalKeys.has(factKey(fact.kind, fact.title)))];
}

export function intentionalStoryChanges(projectId: string) {
  return readSerialHandoff(projectId).decisions ?? [];
}
