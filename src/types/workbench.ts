export type CharacterGroup = "main" | "support" | "mentioned";

export type WorkCharacter = {
  id: string;
  name: string;
  role: string;
  group: CharacterGroup;
  line: string;
  /** Zero-based chapter index in the work; -1 means 尚未登场. */
  firstChapter: number;
  storylines: string[];
  authorEdited?: boolean;
  authorFields?: string[];
  updatedAt?: string;
};

export type StorylineStatus = "active" | "pending" | "done";

export type WorkStoryline = {
  id: string;
  name: string;
  status: StorylineStatus;
  characters: string[];
  /** Zero-based chapter indices sorted ascending when displayed. */
  nodes: number[];
  authorEdited?: boolean;
  authorFields?: string[];
  updatedAt?: string;
};

export type WritingSettings = {
  autoSave: boolean;
  focusHideOverlays: boolean;
  autoRecap: boolean;
};

export type PersonConflict = {
  id: string;
  entity: "character" | "storyline";
  entityId?: string;
  name: string;
  field: string;
  authorValue: string;
  agentValue: string;
  message: string;
  createdAt: string;
};

export type AgentCharacterCandidate = Partial<
  Pick<WorkCharacter, "id" | "name" | "role" | "group" | "line" | "firstChapter" | "storylines">
> & { name: string };

export type AgentStorylineCandidate = Partial<
  Pick<WorkStoryline, "id" | "name" | "status" | "characters" | "nodes">
> & { name: string };

export type MergeResult<T> = {
  items: T[];
  conflicts: PersonConflict[];
  added: T[];
  filled: { id: string; field: string }[];
};

export type TypographyFont = "system" | "songti" | "heiti" | "kaiti";
export type TypographyLineHeight = "compact" | "body" | "relaxed";

export type TypographySettings = {
  /** Target number of full-width Chinese characters per body line (30-80). */
  charsPerLine: number;
  fontSize: number;
  lineHeight: TypographyLineHeight;
  fontFamily: TypographyFont;
};

export type WorkbenchModal = "" | "export" | "versions" | "sessions" | "characters" | "storylines" | "settings" | "typography";

export type ImportPhase = "idle" | "parsing" | "success" | "error";
