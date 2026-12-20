import type { StoryEvidence, StoryMemory } from "./story";

export type WritingPosition = {
  chapterId: number;
  cursorOffset: number;
  scrollTop: number;
  /** Optional end of a range selection; omitted for a collapsed caret. */
  selectionEnd?: number;
};

export type VersionEvidence = StoryEvidence & {
  savedAt: string;
  /** UTF-16 offset in the saved plain text, matching JS string indices. */
  offset: number;
};

export type TextChange = {
  kind: "added" | "deleted" | "modified";
  before?: VersionEvidence;
  after?: VersionEvidence;
};

export type InboxChangeKind = "fact-added" | "state-changed" | "foreshadowing-advanced" | "foreshadowing-resolved" | "conflict" | "inference";

export type InboxCandidate = {
  kind: InboxChangeKind;
  subject: string;
  detail: string;
  before?: VersionEvidence;
  after?: VersionEvidence;
  memoryKind: StoryMemory["kind"];
};

export type InboxChange = InboxCandidate & {
  id: string;
  status: "pending" | "confirmed" | "ignored" | "intentional";
  resolution?: { subject: string; detail: string };
};

export type SaveReport = {
  id: string;
  chapterId: number;
  savedAt: string;
  previousSavedAt?: string;
  textChanges: TextChange[];
  analysis: "not-run" | "pending" | "complete" | "failed";
  changes: InboxChange[];
  /** Which extractor produced the change candidates; older reports omit this field. */
  extractor?: "model" | "local-demo" | "custom";
};

export type ConfirmedFact = Omit<StoryMemory, "status" | "evidence"> & {
  status: "confirmed";
  evidence: VersionEvidence[];
  reportId: string;
  sourceSavedAt: string;
};

export type IntentionalChange = {
  id: string;
  key: string;
  subject: string;
  detail: string;
  evidence: VersionEvidence[];
  source: { reportId: string; changeId: string } | { impactId: string };
  createdAt: string;
};

export type ChapterRange = { startChapterId: number; endChapterId: number };

export type Foreshadowing = {
  id: string;
  title: string;
  planted: VersionEvidence;
  latestMention: VersionEvidence;
  payoff?: VersionEvidence;
  expected?: ChapterRange;
  status: "open" | "resolved" | "shelved";
};

export type ImpactTrigger = {
  subject: string;
  detail: string;
  before?: VersionEvidence;
  after?: VersionEvidence;
};

export type RevisionImpact = {
  id: string;
  trigger: ImpactTrigger;
  evidence: VersionEvidence;
  detail: string;
  source: "text-match" | "model";
};

export type RevisionTask = {
  impact: RevisionImpact;
  createdAt: string;
  status: "open" | "completed";
};

export type SerialHandoffState = {
  recaps: Record<number, string>;
  reports: SaveReport[];
  facts: ConfirmedFact[];
  decisions: IntentionalChange[];
  foreshadowing: Foreshadowing[];
  impacts: RevisionImpact[];
  tasks: RevisionTask[];
};
