import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CompositionEvent as ReactCompositionEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type CSSProperties,
  type RefObject,
} from "react";
import { initialDraft } from "./data/demo";
import { CaretOverlay } from "./components/white/CaretOverlay";
import { ChangePanel } from "./components/white/ChangePanel";
import { CharactersDrawer } from "./components/white/CharactersDrawer";
import { ExportModal } from "./components/white/ExportModal";
import { HandoffPanel, type HandoffEntry } from "./components/white/HandoffPanel";
import { MoreMenu, type MoreAction } from "./components/white/MoreMenu";
import { NewWorkPopover } from "./components/white/NewWorkPopover";
import { SessionsModal } from "./components/white/SessionsModal";
import { SettingsModal } from "./components/white/SettingsModal";
import { StorylinesDrawer } from "./components/white/StorylinesDrawer";
import { TypographyPopover } from "./components/white/TypographyPopover";
import { VersionsModal, type VersionUndo } from "./components/white/VersionsModal";
import { WhiteIcon } from "./components/white/WhiteIcons";
import { WorksPanel } from "./components/white/WorksPanel";
import { generateNovelContinuation } from "./services/model";
import { getModelConfigWithKey, migrateModelSecrets } from "./services/modelConfig";
import {
  analyzeSaveReport,
  confirmedStoryFacts,
  listSaveReports,
  readWritingHandoff,
  recordChapterSave,
  resolveInboxChange,
  subscribeSerialHandoff,
} from "./services/serialHandoff";
import {
  initializePersistentStorage,
  readActiveProjectId,
  readProjects,
  readSavedChapters,
  readStoryAnalysis,
  readWhiteDrafts,
  readWhiteNotes,
  readWorkVersions,
  readWritingPosition,
  deleteWorkVersions,
  saveActiveProjectId,
  saveProjects,
  saveSavedChapter,
  saveSavedChapters,
  saveWhiteDrafts,
  saveWhiteNotes,
  saveWorkVersions,
  saveWritingPosition,
  type WhiteNote,
} from "./services/storage";
import { ensureWhiteWorkspace } from "./services/whiteWorkspace";
import { createBlankProject, createImportedProject } from "./services/createWork";
import type { ParsedImport } from "./services/importWorks";
import {
  ensureActiveSession,
  persistActiveSession,
  type WorkActiveSession,
} from "./services/sessions";
import {
  clearCharacterConflicts,
  clearStorylineConflicts,
  ensureWorkbenchSeeds,
  readCharacterConflicts,
  readCharacters,
  readStorylineConflicts,
  readStorylines,
  readTypographySettings,
  readWritingSettings,
  saveCharacters,
  saveStorylines,
  saveTypographySettings,
  saveWritingSettings,
  defaultTypographySettings,
  defaultWritingSettings,
  normalizeTypographySettings,
} from "./services/workbenchData";
import { typographyCssVars } from "./services/typography";
import {
  createWorkVersion,
  recordManualSnapshot,
  removeVersionById,
} from "./services/versionService";
import type { VersionEvidence, WritingPosition } from "./types/serialHandoff";
import type { Chapter, NovelProject, SavedChapter } from "./types/story";
import type {
  PersonConflict,
  TypographySettings,
  WorkCharacter,
  WorkStoryline,
  WorkbenchModal,
  WritingSettings,
} from "./types/workbench";
import "./white.css";

type DialogMode = "" | "search" | "notes" | "newnote" | "chapters" | "works";

type SessionPosition = { start: number; end: number; scrollTop: number };

type PendingRestore = SessionPosition & {
  projectId: string;
  chapterId: number;
  focus?: boolean;
  locate?: boolean;
};

type BackEntry = {
  projectId: string;
  chapterId: number;
  start: number;
  end: number;
  scrollTop: number;
};

type ChapterUndo = {
  projectId: string;
  projectTitle: string;
  newChapterId: number;
  newChapterIndex: number;
  prevChapterId: number;
  prevPos: SessionPosition;
};

type PendingNote = {
  chapterId: number;
  start: number;
  end: number;
  quote: string;
};

type SearchMatch = {
  chapterId: number;
  chapterIndex: number;
  title: string;
  matchTitle: boolean;
  start: number;
  end: number;
  before: string;
  match: string;
  after: string;
};

type PanelStyle = { left: number; top: number; maxHeight: number };

type PeekState = {
  index: number;
  pct: number;
  keyboard: boolean;
  mode: "hold" | "hover" | "keyboard";
};

type Gesture = {
  id: number;
  x: number;
  drag: boolean;
  timer: number;
};

const pad = (index: number) => String(index + 1).padStart(2, "0");
const count = (value: string) => Array.from(value.replace(/\s/gu, "")).length;
const fmt = (value: number) => new Intl.NumberFormat("zh-CN").format(value);

function testLocalStorage() {
  try {
    const key = "__inkstone_white_probe__";
    localStorage.setItem(key, "1");
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function buildSearchMatches(
  project: NovelProject | undefined,
  drafts: Record<number, string>,
  saved: SavedChapter[],
  query: string,
): SearchMatch[] {
  if (!project || !query) return [];
  const matches: SearchMatch[] = [];
  for (let chapterIndex = 0; chapterIndex < project.chapters.length; chapterIndex++) {
    const chapter = project.chapters[chapterIndex];
    const draft =
      drafts[chapter.id] ??
      saved.find((item) => item.id === chapter.id)?.content ??
      "";
    if (chapter.title.includes(query)) {
      matches.push({
        chapterId: chapter.id,
        chapterIndex,
        title: chapter.title,
        matchTitle: true,
        start: 0,
        end: 0,
        before: "",
        match: "",
        after: "",
      });
      if (matches.length >= 35) break;
    }
    let offset = draft.indexOf(query);
    while (offset !== -1 && matches.length < 35) {
      matches.push({
        chapterId: chapter.id,
        chapterIndex,
        title: chapter.title,
        matchTitle: false,
        start: offset,
        end: offset + query.length,
        before: draft.slice(Math.max(0, offset - 16), offset).trimStart(),
        match: query,
        after: draft.slice(offset + query.length, offset + query.length + 18).trimEnd(),
      });
      offset = draft.indexOf(query, offset + query.length);
    }
    if (matches.length >= 35) break;
  }
  return matches;
}

function App() {
  const [ready, setReady] = useState(false);
  const [projects, setProjects] = useState<NovelProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState("");
  const [savedChapters, setSavedChapters] = useState<SavedChapter[]>([]);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState<WhiteNote[]>([]);
  const [activeChapterId, setActiveChapterId] = useState(0);
  const [backStack, setBackStack] = useState<BackEntry[]>([]);
  const [focusMode, setFocusMode] = useState(false);
  const [dialogMode, setDialogMode] = useState<DialogMode>("");
  const [pendingNote, setPendingNote] = useState<PendingNote | null>(null);
  const [noteText, setNoteText] = useState("");
  const [panelStyle, setPanelStyle] = useState<PanelStyle>({ left: 14, top: 120, maxHeight: 400 });
  const [searchInput, setSearchInput] = useState("");
  const [committedQuery, setCommittedQuery] = useState("");
  const [selectionPos, setSelectionPos] = useState<{ left: number; top: number } | null>(null);
  const [progress, setProgress] = useState({ percent: 0, offset: 0, total: 0, start: 0, end: 0 });
  const [peek, setPeek] = useState<PeekState | null>(null);
  const [titleCompact, setTitleCompact] = useState(false);
  const [deckAutoHidden, setDeckAutoHidden] = useState(false);
  const [deckHovered, setDeckHovered] = useState(false);
  const [deckFocused, setDeckFocused] = useState(false);
  const [handoffDismissed, setHandoffDismissed] = useState(false);
  const [changePanelOpen, setChangePanelOpen] = useState(false);
  const [reports, setReports] = useState<ReturnType<typeof listSaveReports>>([]);
  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [handoffTick, setHandoffTick] = useState(0);
  const [aiBusy, setAiBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [storageFallback, setStorageFallback] = useState(!testLocalStorage());
  const [restoreTick, setRestoreTick] = useState(0);
  const [workbenchModal, setWorkbenchModal] = useState<WorkbenchModal>("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const [newWorkOpen, setNewWorkOpen] = useState(false);
  const [anchorLeft, setAnchorLeft] = useState<number | null>(null);
  const [bodyCaretReady, setBodyCaretReady] = useState(false);
  const [titleCaretReady, setTitleCaretReady] = useState(false);
  const [editorFocused, setEditorFocused] = useState(false);
  const [titleFocused, setTitleFocused] = useState(false);
  const [windowFocused, setWindowFocused] = useState(true);
  const [composing, setComposing] = useState(false);
  const [titleComposing, setTitleComposing] = useState(false);
  const [titleEditTick, setTitleEditTick] = useState(0);
  const [workToast, setWorkToast] = useState("");
  const [moreFocusHold, setMoreFocusHold] = useState(false);
  const [worksFocusSignal, setWorksFocusSignal] = useState(0);
  const [worksFocusNewSignal, setWorksFocusNewSignal] = useState(0);
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [chapterUndoToast, setChapterUndoToast] = useState<ChapterUndo | null>(null);
  const [exportTargetProjectId, setExportTargetProjectId] = useState("");
  const [versionsInitialChapter, setVersionsInitialChapter] = useState(0);
  const [versionUndo, setVersionUndo] = useState<VersionUndo | null>(null);
  const [undoToast, setUndoToast] = useState<VersionUndo | null>(null);
  const [characters, setCharacters] = useState<WorkCharacter[]>([]);
  const [storylines, setStorylines] = useState<WorkStoryline[]>([]);
  const [workSettings, setWorkSettings] = useState<WritingSettings>(defaultWritingSettings);
  const [typography, setTypography] = useState<TypographySettings>(defaultTypographySettings);
  const [characterConflicts, setCharacterConflicts] = useState<PersonConflict[]>([]);
  const [storylineConflicts, setStorylineConflicts] = useState<PersonConflict[]>([]);
  const [activeSession, setActiveSession] = useState<WorkActiveSession | null>(null);
  const [handoffManualOpen, setHandoffManualOpen] = useState(false);
  const [modelConfigured, setModelConfigured] = useState(false);

  const viewportRef = useRef<HTMLElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const typeAnchorRef = useRef<HTMLButtonElement | null>(null);
  const newWorkButtonRef = useRef<HTMLButtonElement | null>(null);
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const workToastTimerRef = useRef(0);
  const deckRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const selectionBarRef = useRef<HTMLButtonElement | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement | null>(null);
  const notesButtonRef = useRef<HTMLButtonElement | null>(null);
  const focusButtonRef = useRef<HTMLButtonElement | null>(null);
  const workButtonRef = useRef<HTMLButtonElement | null>(null);
  const chaptersButtonRef = useRef<HTMLButtonElement | null>(null);
  const historyButtonRef = useRef<HTMLButtonElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const titleEditingRef = useRef(false);
  titleEditingRef.current = titleEditing;
  const titleDraftRef = useRef("");
  titleDraftRef.current = titleDraft;
  const titleComposingRef = useRef(false);
  const titleCommittedRef = useRef(false);
  const chapterUndoTimerRef = useRef(0);
  const chapterUndoRef = useRef<ChapterUndo | null>(null);
  chapterUndoRef.current = chapterUndoToast;
  const workbenchOwnerRef = useRef<HTMLElement | null>(null);
  const workbenchModalRef = useRef<WorkbenchModal>("");
  workbenchModalRef.current = workbenchModal;
  const moreOpenRef = useRef(false);
  moreOpenRef.current = moreOpen;
  const typeOpenRef = useRef(false);
  typeOpenRef.current = typeOpen;
  const newWorkOpenRef = useRef(false);
  newWorkOpenRef.current = newWorkOpen;
  const undoToastTimerRef = useRef(0);
  const versionUndoRef = useRef<VersionUndo | null>(null);
  versionUndoRef.current = versionUndo;
  const idleSaveTimerRef = useRef(0);
  const saveNowRef = useRef<(options?: { showPanel?: boolean; silent?: boolean; manual?: boolean }) => Promise<void>>(async () => undefined);
  const workSettingsRef = useRef<WritingSettings>(defaultWritingSettings);
  workSettingsRef.current = workSettings;
  const charactersRef = useRef<WorkCharacter[]>([]);
  charactersRef.current = characters;
  const storylinesRef = useRef<WorkStoryline[]>([]);
  storylinesRef.current = storylines;
  const activeSessionRef = useRef<WorkActiveSession | null>(null);
  activeSessionRef.current = activeSession;
  const handoffOpenRef = useRef(false);

  const dialogModeRef = useRef<DialogMode>("");
  dialogModeRef.current = dialogMode;
  const focusModeRef = useRef(false);
  focusModeRef.current = focusMode;
  const activeProjectRef = useRef<NovelProject | undefined>(undefined);
  const projectsRef = useRef<NovelProject[]>([]);
  projectsRef.current = projects;
  const activeProject = projects.find((project) => project.id === activeProjectId);
  activeProjectRef.current = activeProject;
  const activeProjectIdRef = useRef("");
  activeProjectIdRef.current = activeProjectId;
  const activeChapterRef = useRef(0);
  activeChapterRef.current = activeChapterId;
  const draftsRef = useRef<Record<number, string>>({});
  draftsRef.current = drafts;
  const notesRef = useRef<WhiteNote[]>([]);
  notesRef.current = notes;
  const savedChaptersRef = useRef<SavedChapter[]>([]);
  savedChaptersRef.current = savedChapters;
  const sessionPositionsRef = useRef(new Map<number, SessionPosition>());
  const pendingRestoreRef = useRef<PendingRestore | null>(null);
  const suppressRef = useRef(false);
  const composingRef = useRef(false);
  const gestureRef = useRef<Gesture | null>(null);
  const spacePreviewRef = useRef(false);
  const ignoreHoverRef = useRef(false);
  const focusSnapshotRef = useRef<BackEntry | null>(null);
  const panelOwnerRef = useRef<HTMLElement | null>(null);
  const pendingNoteRef = useRef<PendingNote | null>(null);
  pendingNoteRef.current = pendingNote;
  const backStackRef = useRef<BackEntry[]>([]);
  backStackRef.current = backStack;
  const savingRef = useRef(false);
  const positionTimerRef = useRef(0);
  const draftTimerRef = useRef(0);
  const scrollTimerRef = useRef(0);
  const compactRef = useRef(false);
  compactRef.current = titleCompact;
  const readyRef = useRef(false);
  readyRef.current = ready;
  const deckHoveredRef = useRef(false);
  deckHoveredRef.current = deckHovered;
  const noteTextRef = useRef("");
  noteTextRef.current = noteText;

  const activeIndex = activeProject
    ? activeProject.chapters.findIndex((chapter) => chapter.id === activeChapterId)
    : -1;
  const currentChapter = activeIndex >= 0 ? activeProject?.chapters[activeIndex] : undefined;
  const draft = drafts[activeChapterId] ?? "";
  const wordCount = useMemo(() => count(draft), [draft]);
  const currentChapterNotes = useMemo(
    () => notes.filter((note) => note.chapterId === activeChapterId),
    [notes, activeChapterId],
  );
  const searchMatches = useMemo(
    () => buildSearchMatches(activeProject, drafts, savedChapters, committedQuery.trim()),
    [activeProject, drafts, savedChapters, committedQuery],
  );
  const saveStatusText = storageFallback ? "已保留于当前页面" : "已保存到本机";

  const editorValue = () => editorRef.current?.value ?? draftsRef.current[activeChapterRef.current] ?? "";

  const resizeEditor = () => {
    const editor = editorRef.current;
    const viewport = viewportRef.current;
    if (!editor || !viewport) return;
    const y = viewport.scrollTop;
    editor.style.height = "1px";
    editor.style.height = `${editor.scrollHeight}px`;
    viewport.scrollTop = y;
  };

  const markerPoint = (offset: number): [number, number] => {
    const editor = editorRef.current;
    if (!editor) return [0, 0];
    const style = getComputedStyle(editor);
    const mirror = document.createElement("div");
    const marker = document.createElement("span");
    Object.assign(mirror.style, {
      position: "fixed",
      left: "0",
      top: "0",
      visibility: "hidden",
      width: `${editor.clientWidth}px`,
      whiteSpace: "pre-wrap",
      overflowWrap: "break-word",
      font: style.font,
      letterSpacing: style.letterSpacing,
      lineHeight: style.lineHeight,
      tabSize: style.tabSize,
    });
    marker.textContent = "\u200b";
    mirror.append(
      document.createTextNode(editor.value.slice(0, offset)),
      marker,
      document.createTextNode(editor.value.slice(offset)),
    );
    document.body.append(mirror);
    const a = marker.getBoundingClientRect();
    const b = editor.getBoundingClientRect();
    const xy: [number, number] = [a.left + b.left, a.top + b.top];
    mirror.remove();
    return xy;
  };

  const safeWritePosition = (projectId: string, position: WritingPosition) => {
    try {
      void saveWritingPosition(projectId, position).catch(() => undefined);
    } catch {
      /* preview environments without localStorage keep state in memory */
    }
  };

  const persistPositionNow = () => {
    const project = activeProjectRef.current;
    const chapterId = activeChapterRef.current;
    if (!project) return;
    const pos = sessionPositionsRef.current.get(chapterId);
    if (!pos) return;
    const payload: WritingPosition = {
      chapterId,
      cursorOffset: pos.start,
      scrollTop: pos.scrollTop,
      ...(pos.end !== pos.start ? { selectionEnd: pos.end } : {}),
    };
    safeWritePosition(project.id, payload);
  };

  const schedulePositionPersist = () => {
    window.clearTimeout(positionTimerRef.current);
    positionTimerRef.current = window.setTimeout(persistPositionNow, 120);
  };

  const persistDraftNow = () => {
    const project = activeProjectRef.current;
    if (!project) return;
    try {
      saveWhiteDrafts(project.id, draftsRef.current);
    } catch {
      /* ignore unavailable localStorage */
    }
  };

  const scheduleDraftPersist = () => {
    window.clearTimeout(draftTimerRef.current);
    draftTimerRef.current = window.setTimeout(persistDraftNow, 180);
  };

  const capture = () => {
    const editor = editorRef.current;
    const viewport = viewportRef.current;
    const project = activeProjectRef.current;
    if (!editor || !viewport || !project || suppressRef.current) return undefined;
    const pos: SessionPosition = {
      start: editor.selectionStart,
      end: editor.selectionEnd,
      scrollTop: viewport.scrollTop,
    };
    sessionPositionsRef.current.set(activeChapterRef.current, pos);
    schedulePositionPersist();
    return pos;
  };

  const updateProgress = () => {
    const editor = editorRef.current;
    if (!editor) return;
    const total = count(editor.value);
    const offset = count(editor.value.slice(0, editor.selectionEnd));
    setProgress({
      percent: total ? Math.round((offset * 100) / total) : 0,
      offset,
      total,
      start: editor.selectionStart,
      end: editor.selectionEnd,
    });
  };

  const updateSelection = () => {
    const editor = editorRef.current;
    if (
      composingRef.current ||
      !editor ||
      document.activeElement !== editor ||
      editor.selectionEnd === editor.selectionStart ||
      dialogModeRef.current ||
      gestureRef.current ||
      focusModeRef.current
    ) {
      setSelectionPos(null);
      return;
    }
    const [x, y] = markerPoint(editor.selectionStart);
    const viewport = viewportRef.current;
    if (!viewport) return;
    const v = viewport.getBoundingClientRect();
    if (y < v.top + 7 || y > v.bottom - 20) {
      setSelectionPos(null);
      return;
    }
    const width = selectionBarRef.current?.offsetWidth ?? 128;
    setSelectionPos({
      left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      top: Math.max(79, y - 43),
    });
  };

  const updateDeckAutoHide = () => {
    if (focusModeRef.current) {
      setDeckAutoHidden(false);
      return false;
    }
    const editor = editorRef.current;
    const viewport = viewportRef.current;
    if (!editor || !viewport || document.activeElement !== editor) {
      setDeckAutoHidden(false);
      return false;
    }
    const [, y] = markerPoint(editor.selectionEnd);
    const v = viewport.getBoundingClientRect();
    const hidden = y > v.bottom - 306;
    setDeckAutoHidden(hidden);
    return hidden;
  };

  const adjustNotes = (before: string, after: string) => {
    const chapterId = activeChapterRef.current;
    let prefix = 0;
    let suffix = 0;
    while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
    while (
      suffix < before.length - prefix &&
      suffix < after.length - prefix &&
      before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
    ) {
      suffix++;
    }
    const oldEnd = before.length - suffix;
    const delta = after.length - before.length;
    let changed = false;
    const next = notesRef.current.map((note) => {
      if (note.chapterId !== chapterId || note.orphan || note.end <= prefix) return note;
      if (note.start >= oldEnd) {
        changed = true;
        return { ...note, start: note.start + delta, end: note.end + delta };
      }
      if (after.slice(note.start, note.end) !== note.quote) {
        changed = true;
        return { ...note, orphan: true };
      }
      return note;
    });
    if (changed) {
      notesRef.current = next;
      setNotes(next);
      try {
        if (activeProjectRef.current) saveWhiteNotes(activeProjectRef.current.id, next);
      } catch {
        /* ignore */
      }
    }
  };

  const scheduleIdleSave = () => {
    window.clearTimeout(idleSaveTimerRef.current);
    idleSaveTimerRef.current = 0;
    if (workSettingsRef.current.autoSave === false) return;
    idleSaveTimerRef.current = window.setTimeout(() => {
      idleSaveTimerRef.current = 0;
      const project = activeProjectRef.current;
      const chapterId = activeChapterRef.current;
      if (!project) return;
      const savedContent = readSavedChapters(project.id).find((item) => item.id === chapterId)?.content;
      const current = editorValue();
      if (savedContent !== current) void saveNowRef.current({ showPanel: false, silent: true, manual: false });
    }, 1100);
  };

  const commitInput = (value: string) => {
    const chapterId = activeChapterRef.current;
    const previous = draftsRef.current[chapterId] ?? "";
    let changed = false;
    if (previous !== value) {
      changed = true;
      if (handoffManualOpen) setHandoffManualOpen(false);
      adjustNotes(previous, value);
      const next = { ...draftsRef.current, [chapterId]: value };
      draftsRef.current = next;
      setDrafts(next);
      scheduleDraftPersist();
    }
    capture();
    resizeEditor();
    updateProgress();
    updateSelection();
    updateDeckAutoHide();
    if (changed) scheduleIdleSave();
  };

  const closePanel = (restore = true) => {
    if (!dialogModeRef.current) return;
    const target = panelOwnerRef.current;
    const wasSearch = dialogModeRef.current === "search";
    dialogModeRef.current = "";
    setDialogMode("");
    pendingNoteRef.current = null;
    setPendingNote(null);
    setNoteText("");
    document.querySelectorAll("[data-panel-trigger]").forEach((element) => element.setAttribute("aria-expanded", "false"));
    if (restore) {
      const editor = editorRef.current;
      if (
        target &&
        target.isConnected &&
        target !== document.body &&
        target !== document.documentElement
      ) {
        target.focus({ preventScroll: true });
      } else editor?.focus({ preventScroll: true });
    }
    if (wasSearch) updateSelection();
  };

  const positionPanel = () => {
    const mode = dialogModeRef.current;
    if (!mode || mode === "search") return;
    const el = panelRef.current;
    const owner = panelOwnerRef.current;
    if (!el) return;
    const margin = 14;
    const above = mode === "chapters";
    const width = Math.min(mode === "chapters" ? 340 : mode === "works" ? 360 : 358, window.innerWidth - 30);
    let x = 15;
    let y = 120;
    if (mode === "newnote" && pendingNoteRef.current) {
      const [left, top] = markerPoint(pendingNoteRef.current.start);
      x = left + 4;
      y = Math.max(82, top + 25);
    } else if (owner) {
      const r = owner.getBoundingClientRect();
      x = mode === "notes" ? r.right - width : r.left;
      y = above ? r.top - 11 : r.bottom + 10;
    }
    const available = above ? y - margin : window.innerHeight - y - margin;
    const height = el.offsetHeight || 220;
    const top = above ? y - height : Math.min(y, window.innerHeight - height - margin);
    setPanelStyle({
      left: Math.max(margin, Math.min(window.innerWidth - width - margin, x)),
      top: Math.max(margin, Math.min(window.innerHeight - 60, top)),
      maxHeight: Math.max(150, Math.min(mode === "works" ? 600 : 430, available)),
    });
  };

  const clearUndoToast = () => {
    window.clearTimeout(undoToastTimerRef.current);
    undoToastTimerRef.current = 0;
    setUndoToast(null);
  };

  const closeMoreMenu = (restore = false) => {
    if (!moreOpenRef.current) return;
    moreOpenRef.current = false;
    setMoreOpen(false);
    if (restore) {
      window.setTimeout(() => moreButtonRef.current?.focus({ preventScroll: true }), 0);
    }
  };

  const closeTypePopover = (restore = false) => {
    if (!typeOpenRef.current) return;
    typeOpenRef.current = false;
    setTypeOpen(false);
    if (restore) {
      window.setTimeout(() => typeAnchorRef.current?.focus({ preventScroll: true }), 0);
    }
  };

  const closeNewWorkPopover = (restore = false) => {
    if (!newWorkOpenRef.current) return;
    newWorkOpenRef.current = false;
    setNewWorkOpen(false);
    if (restore) {
      window.setTimeout(() => newWorkButtonRef.current?.focus({ preventScroll: true }), 0);
    }
  };

  const closeWorkbench = (restore = true) => {
    const mode = workbenchModalRef.current;
    if (!mode) return;
    workbenchModalRef.current = "";
    setWorkbenchModal("");
    const owner = workbenchOwnerRef.current;
    workbenchOwnerRef.current = null;
    const pendingUndo = versionUndoRef.current;
    setVersionUndo(null);
    versionUndoRef.current = null;
    if (mode === "versions" && pendingUndo && restore) {
      clearUndoToast();
      setUndoToast(pendingUndo);
      undoToastTimerRef.current = window.setTimeout(() => setUndoToast(null), 9000);
    }
    if (restore) {
      window.setTimeout(() => {
        const editor = editorRef.current;
        const target = owner && owner.isConnected ? owner : editor;
        target?.focus({ preventScroll: true });
        if (target === editor && editor && editor.selectionStart === editor.selectionEnd) {
          const pos = sessionPositionsRef.current.get(activeChapterRef.current);
          if (pos) editor.setSelectionRange(pos.start, pos.end);
        }
      }, 0);
    }
  };

  const openWorkbench = (
    mode: Exclude<WorkbenchModal, "">,
    owner?: HTMLElement | null,
    extra?: { projectId?: string; chapterId?: number },
  ) => {
    if (focusModeRef.current) return;
    if (dialogModeRef.current) closePanel(false);
    closeMoreMenu(false);
    closeTypePopover(false);
    closeNewWorkPopover(false);
    setChangePanelOpen(false);
    setHandoffDismissed(true);
    setHandoffManualOpen(false);
    setPeek(null);
    setSelectionPos(null);
    if (mode === "export") {
      setExportTargetProjectId(extra?.projectId ?? activeProjectIdRef.current);
    }
    if (mode === "versions") {
      setVersionsInitialChapter(extra?.chapterId ?? activeChapterRef.current);
    }
    if (mode === "characters" || mode === "storylines") {
      const projectId = activeProjectIdRef.current;
      setCharacters(readCharacters(projectId));
      setStorylines(readStorylines(projectId));
      if (mode === "characters") setCharacterConflicts(readCharacterConflicts(projectId));
      if (mode === "storylines") setStorylineConflicts(readStorylineConflicts(projectId));
    }
    workbenchOwnerRef.current =
      owner ??
      (document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body &&
      document.activeElement !== document.documentElement
        ? document.activeElement
        : editorRef.current);
    workbenchModalRef.current = mode;
    setWorkbenchModal(mode);
  };

  const openWorksPanel = (
    focusImport = false,
    owner: HTMLElement | null = workButtonRef.current,
    focusNewWork = false,
  ) => {
    if (focusModeRef.current) return;
    if (dialogModeRef.current === "works") {
      if (focusNewWork) {
        closeTypePopover(false);
        closeNewWorkPopover(false);
        setWorksFocusNewSignal((value) => value + 1);
        window.setTimeout(() => {
          const input = document.querySelector<HTMLInputElement>("#new-work-title");
          input?.scrollIntoView({ block: "nearest" });
          input?.focus({ preventScroll: true });
        }, 0);
        return;
      }
      if (focusImport) {
        closeTypePopover(false);
        closeNewWorkPopover(false);
        setWorksFocusSignal((value) => value + 1);
        window.setTimeout(() => document.querySelector<HTMLElement>("#import-drop")?.focus({ preventScroll: true }), 0);
        return;
      }
      closePanel(true);
      return;
    }
    if (workbenchModalRef.current) closeWorkbench(false);
    closeMoreMenu(false);
    closeTypePopover(false);
    closeNewWorkPopover(false);
    if (dialogModeRef.current) closePanel(false);
    setChangePanelOpen(false);
    setHandoffDismissed(true);
    setHandoffManualOpen(false);
    setPeek(null);
    setSelectionPos(null);
    capture();
    pendingNoteRef.current = null;
    setPendingNote(null);
    panelOwnerRef.current = owner;
    dialogModeRef.current = "works";
    setDialogMode("works");
    setWorksFocusSignal(focusImport ? (value) => value + 1 : 0);
    setWorksFocusNewSignal(focusNewWork ? (value) => value + 1 : 0);
    if (focusImport) {
      window.setTimeout(() => document.querySelector<HTMLElement>("#import-drop")?.focus({ preventScroll: true }), 30);
    }
  };

  const openTypePopover = () => {
    if (focusModeRef.current) return;
    closeMoreMenu(false);
    closePanel(false);
    closeNewWorkPopover(false);
    if (workbenchModalRef.current) closeWorkbench(false);
    setChangePanelOpen(false);
    setHandoffDismissed(true);
    setHandoffManualOpen(false);
    setPeek(null);
    setSelectionPos(null);
    typeOpenRef.current = true;
    setTypeOpen(true);
  };

  const toggleTypePopover = () => {
    if (typeOpenRef.current) closeTypePopover(true);
    else openTypePopover();
  };

  const openNewWorkPopover = () => {
    if (focusModeRef.current) return;
    closeMoreMenu(false);
    closePanel(false);
    closeTypePopover(false);
    if (workbenchModalRef.current) closeWorkbench(false);
    setChangePanelOpen(false);
    setHandoffDismissed(true);
    setHandoffManualOpen(false);
    setPeek(null);
    setSelectionPos(null);
    newWorkOpenRef.current = true;
    setNewWorkOpen(true);
    window.setTimeout(() => {
      if (newWorkOpenRef.current) document.querySelector<HTMLInputElement>("#nw-input")?.focus({ preventScroll: true });
    }, 0);
  };

  const toggleNewWorkPopover = () => {
    if (newWorkOpenRef.current) closeNewWorkPopover(true);
    else openNewWorkPopover();
  };

  const showWorkToast = (text: string) => {
    window.clearTimeout(workToastTimerRef.current);
    setWorkToast(text);
    workToastTimerRef.current = window.setTimeout(() => {
      workToastTimerRef.current = 0;
      setWorkToast("");
    }, 9000);
  };

  const clearChapterUndoToast = () => {
    window.clearTimeout(chapterUndoTimerRef.current);
    chapterUndoTimerRef.current = 0;
    chapterUndoRef.current = null;
    setChapterUndoToast(null);
  };

  const renameChapter = (project: NovelProject, chapter: Chapter, newTitle: string) => {
    const nextProjects = projectsRef.current.map((item) =>
      item.id !== project.id
        ? item
        : {
            ...item,
            chapters: item.chapters.map((entry) =>
              entry.id === chapter.id ? { ...entry, title: newTitle } : entry,
            ),
          },
    );
    saveProjects(nextProjects);
    projectsRef.current = nextProjects;
    setProjects(nextProjects);
    const saved = readSavedChapters(project.id);
    const previousSaved = saved.find((entry) => entry.id === chapter.id);
    if (previousSaved) {
      const renamedSaved: SavedChapter = { ...previousSaved, title: newTitle };
      const nextSaved = [...saved.filter((entry) => entry.id !== chapter.id), renamedSaved].sort(
        (a, b) => a.id - b.id,
      );
      saveSavedChapters(project.id, nextSaved);
      savedChaptersRef.current = nextSaved;
      setSavedChapters(nextSaved);
      void saveSavedChapter(project.id, project.title, renamedSaved).catch((error) =>
        console.error("无法同步章节标题", error),
      );
    }
    const versions = readWorkVersions(project.id, chapter.id);
    if (versions.length) {
      saveWorkVersions(
        project.id,
        chapter.id,
        versions.map((version) => ({ ...version, title: newTitle })),
      );
    }
    setNotice("已更新章节标题。");
  };

  const startTitleEdit = () => {
    const project = activeProjectRef.current;
    const chapter = project?.chapters.find((item) => item.id === activeChapterRef.current);
    if (!project || !chapter || focusModeRef.current) return;
    if (dialogModeRef.current || workbenchModalRef.current || moreOpenRef.current) return;
    titleCommittedRef.current = false;
    titleComposingRef.current = false;
    titleDraftRef.current = chapter.title;
    setTitleDraft(chapter.title);
    setTitleEditing(true);
    setTitleEditTick((tick) => tick + 1);
  };

  const commitTitleEdit = (focusTitle = false) => {
    if (!titleEditingRef.current || titleCommittedRef.current) return;
    titleCommittedRef.current = true;
    const project = activeProjectRef.current;
    const chapterId = activeChapterRef.current;
    const chapter = project?.chapters.find((item) => item.id === chapterId);
    const nextTitle = titleDraftRef.current.trim() || "未命名章节";
    setTitleEditing(false);
    if (!project || !chapter) return;
    if (nextTitle !== chapter.title) renameChapter(project, chapter, nextTitle);
    setTitleDraft(nextTitle);
    if (focusTitle) {
      window.setTimeout(() => editorRef.current?.focus({ preventScroll: true }), 0);
    }
  };

  const cancelTitleEdit = (focusTitle = true) => {
    if (!titleEditingRef.current) return;
    titleCommittedRef.current = true;
    titleComposingRef.current = false;
    const project = activeProjectRef.current;
    const chapter = project?.chapters.find((item) => item.id === activeChapterRef.current);
    setTitleDraft(chapter?.title || "");
    setTitleEditing(false);
    if (focusTitle) {
      window.setTimeout(() => editorRef.current?.focus({ preventScroll: true }), 0);
    }
  };

  const flushTitleEdit = () => {
    if (titleEditingRef.current) commitTitleEdit(false);
  };

  const createNewChapter = () => {
    const project = activeProjectRef.current;
    if (!project) return;
    if (dialogModeRef.current) closePanel(false);
    if (workbenchModalRef.current) closeWorkbench(false);
    closeMoreMenu(false);
    closeTypePopover(false);
    closeNewWorkPopover(false);
    clearUndoToast();
    clearChapterUndoToast();
    flushTitleEdit();
    capture();
    persistDraftNow();
    persistPositionNow();
    const prevChapterId = activeChapterRef.current;
    const prevPos = sessionPositionsRef.current.get(prevChapterId) ?? {
      start: editorRef.current?.selectionStart ?? 0,
      end: editorRef.current?.selectionEnd ?? 0,
      scrollTop: viewportRef.current?.scrollTop ?? 0,
    };
    const newId = Math.max(0, ...project.chapters.map((chapter) => chapter.id)) + 1;
    const newChapter: Chapter = {
      id: newId,
      title: "未命名章节",
      words: "0",
      status: "draft",
    };
    const nextProjects = projectsRef.current.map((item) =>
      item.id !== project.id
        ? item
        : { ...item, chapters: [...item.chapters, newChapter] },
    );
    saveProjects(nextProjects);
    projectsRef.current = nextProjects;
    setProjects(nextProjects);
    const nextDrafts = { ...draftsRef.current, [newId]: "" };
    draftsRef.current = nextDrafts;
    setDrafts(nextDrafts);
    saveWhiteDrafts(project.id, nextDrafts);
    saveWorkVersions(project.id, newId, [
      createWorkVersion(newId, "未命名章节", "", "新章初稿"),
    ]);
    const session = activeSessionRef.current;
    if (session && session.bookId === project.id) {
      const nextSession = { ...session, baseline: [...session.baseline, 0] };
      activeSessionRef.current = nextSession;
      setActiveSession(nextSession);
      persistActiveSession(project.id, nextSession);
    }
    sessionPositionsRef.current.set(newId, { start: 0, end: 0, scrollTop: 0 });
    pendingRestoreRef.current = {
      projectId: project.id,
      chapterId: newId,
      start: 0,
      end: 0,
      scrollTop: 0,
      focus: false,
    };
    setReports(listSaveReports(project.id, newId));
    setActiveReportId(null);
    setHandoffDismissed(false);
    setHandoffManualOpen(false);
    setChangePanelOpen(false);
    setPeek(null);
    setSelectionPos(null);
    titleCommittedRef.current = false;
    titleComposingRef.current = false;
    titleDraftRef.current = "新章节";
    setTitleDraft("新章节");
    setTitleEditing(true);
    setTitleEditTick((tick) => tick + 1);
    compactRef.current = false;
    setTitleCompact(false);
    const undoRecord: ChapterUndo = {
      projectId: project.id,
      projectTitle: project.title,
      newChapterId: newId,
      newChapterIndex: project.chapters.length,
      prevChapterId,
      prevPos: { ...prevPos },
    };
    chapterUndoRef.current = undoRecord;
    setChapterUndoToast(undoRecord);
    chapterUndoTimerRef.current = window.setTimeout(() => {
      chapterUndoRef.current = null;
      setChapterUndoToast(null);
    }, 9000);
    activeChapterRef.current = newId;
    setActiveChapterId(newId);
  };

  const undoNewChapter = (record: ChapterUndo | null) => {
    if (!record) return;
    const project = projectsRef.current.find((item) => item.id === record.projectId);
    if (!project || !project.chapters.some((chapter) => chapter.id === record.newChapterId)) {
      clearChapterUndoToast();
      return;
    }
    const activeProject = activeProjectIdRef.current === project.id;
    const storedDrafts = activeProject ? { ...draftsRef.current } : readWhiteDrafts(project.id);
    const newContent = activeProject
      ? storedDrafts[record.newChapterId] ?? ""
      : storedDrafts[String(record.newChapterId)] ?? "";
    if (String(newContent).trim() !== "") {
      clearChapterUndoToast();
      setNotice("新章已有内容，无法撤销新建章节。");
      return;
    }
    if (titleEditingRef.current) {
      titleCommittedRef.current = true;
      titleDraftRef.current = "";
      setTitleDraft("");
      setTitleEditing(false);
    }
    const nextProjects = projectsRef.current.map((item) =>
      item.id !== project.id
        ? item
        : { ...item, chapters: item.chapters.filter((chapter) => chapter.id !== record.newChapterId) },
    );
    saveProjects(nextProjects);
    projectsRef.current = nextProjects;
    const activeNow = nextProjects.find((item) => item.id === activeProjectIdRef.current);
    if (activeNow) activeProjectRef.current = activeNow;
    setProjects(nextProjects);
    if (activeProject) {
      delete storedDrafts[record.newChapterId];
      draftsRef.current = storedDrafts;
      setDrafts(storedDrafts);
    }
    saveWhiteDrafts(project.id, storedDrafts);
    const saved = readSavedChapters(project.id);
    const nextSaved = saved.filter((entry) => entry.id !== record.newChapterId);
    saveSavedChapters(project.id, nextSaved);
    if (activeProject) {
      savedChaptersRef.current = nextSaved;
      setSavedChapters(nextSaved);
    }
    deleteWorkVersions(project.id, record.newChapterId);
    const session = activeSessionRef.current;
    if (session && session.bookId === project.id) {
      const remaining = nextProjects.find((item) => item.id === project.id)?.chapters.length ?? 0;
      const nextSession = { ...session, baseline: session.baseline.slice(0, remaining) };
      activeSessionRef.current = nextSession;
      setActiveSession(nextSession);
      persistActiveSession(project.id, nextSession);
    }
    clearChapterUndoToast();
    if (activeProject) {
      const previousChapter = nextProjects
        .find((item) => item.id === project.id)
        ?.chapters.find((chapter) => chapter.id === record.prevChapterId);
      const restoreId =
        previousChapter?.id ??
        nextProjects.find((item) => item.id === project.id)?.chapters.slice(-1)[0]?.id ??
        0;
      sessionPositionsRef.current.set(restoreId, record.prevPos);
      pendingRestoreRef.current = {
        projectId: project.id,
        chapterId: restoreId,
        start: record.prevPos.start,
        end: record.prevPos.end,
        scrollTop: record.prevPos.scrollTop,
        focus: true,
      };
      setReports(listSaveReports(project.id, restoreId));
      setActiveReportId(null);
      activeChapterRef.current = restoreId;
      setActiveChapterId(restoreId);
      setRestoreTick((tick) => tick + 1);
    }
    setNotice("已撤销新建章节。");
  };

  const openMoreMenu = () => {
    if (focusModeRef.current) return;
    if (dialogModeRef.current) closePanel(false);
    if (workbenchModalRef.current) closeWorkbench(false);
    closeTypePopover(false);
    closeNewWorkPopover(false);
    setChangePanelOpen(false);
    setHandoffDismissed(true);
    setHandoffManualOpen(false);
    setPeek(null);
    setSelectionPos(null);
    moreOpenRef.current = true;
    setMoreOpen(true);
  };

  const toggleMoreMenu = () => {
    if (moreOpenRef.current) closeMoreMenu(true);
    else openMoreMenu();
  };

  const replaceDraftContent = (chapterId: number, content: string) => {
    const project = activeProjectRef.current;
    if (!project) return;
    const next = { ...draftsRef.current, [chapterId]: content };
    draftsRef.current = next;
    setDrafts(next);
    try {
      saveWhiteDrafts(project.id, next);
    } catch {
      /* ignore */
    }
    if (activeChapterRef.current !== chapterId) return;
    const editor = editorRef.current;
    if (!editor) return;
    const start = Math.min(editor.selectionStart, content.length);
    const end = Math.min(editor.selectionEnd, content.length);
    suppressRef.current = true;
    editor.value = content;
    resizeEditor();
    editor.setSelectionRange(start, Math.max(start, end));
    suppressRef.current = false;
    updateProgress();
    updateSelection();
    updateDeckAutoHide();
  };

  const applyVersionUndo = (undo: VersionUndo | null) => {
    if (!undo) return;
    removeVersionById(undo.projectId, undo.chapterId, undo.backupVersionId);
    if (undo.projectId === activeProjectIdRef.current) {
      replaceDraftContent(undo.chapterId, undo.previousContent);
    } else {
      const stored = readWhiteDrafts(undo.projectId);
      stored[String(undo.chapterId)] = undo.previousContent;
      saveWhiteDrafts(undo.projectId, stored);
    }
    clearUndoToast();
  };

  const jumpToChapterIndex = (chapterIndex: number) => {
    const project = activeProjectRef.current;
    if (!project) return;
    const chapter = project.chapters[chapterIndex];
    closeWorkbench(false);
    closePanel(false);
    setChangePanelOpen(false);
    setHandoffDismissed(false);
    setHandoffManualOpen(false);
    setPeek(null);
    if (!chapter) {
      editorRef.current?.focus({ preventScroll: true });
      return;
    }
    if (chapter.id === activeChapterRef.current) {
      window.setTimeout(() => {
        const viewport = viewportRef.current;
        if (viewport) viewport.scrollTop = 0;
        compactRef.current = false;
        setTitleCompact(false);
        editorRef.current?.focus({ preventScroll: true });
        editorRef.current?.setSelectionRange(0, 0);
        capture();
        updateProgress();
        updateSelection();
        updateDeckAutoHide();
        persistPositionNow();
      }, 0);
    } else {
      navigate(chapter.id);
    }
  };

  const handleMoreAction = (action: MoreAction) => {
    closeMoreMenu(false);
    if (action === "export") {
      openWorkbench("export", moreButtonRef.current, { projectId: activeProjectIdRef.current });
    } else if (action === "import") {
      openWorksPanel(true, workButtonRef.current);
    } else if (action === "versions") {
      openWorkbench("versions", moreButtonRef.current, { chapterId: activeChapterRef.current });
    } else {
      openWorkbench(action, moreButtonRef.current);
    }
  };

  const updateWorkSettings = (next: WritingSettings) => {
    setWorkSettings(next);
    workSettingsRef.current = next;
    const project = activeProjectRef.current;
    if (project) saveWritingSettings(project.id, next);
    if (next.autoSave === false) {
      window.clearTimeout(idleSaveTimerRef.current);
      idleSaveTimerRef.current = 0;
    }
  };

  const updateTypography = (next: TypographySettings) => {
    const normalized = normalizeTypographySettings(next);
    setTypography(normalized);
    const project = activeProjectRef.current;
    if (project) saveTypographySettings(project.id, normalized);
  };

  const reportBodyCaretAvailable = useCallback((ok: boolean) => {
    setBodyCaretReady((prev) => (prev === ok ? prev : ok));
  }, []);
  const reportTitleCaretAvailable = useCallback((ok: boolean) => {
    setTitleCaretReady((prev) => (prev === ok ? prev : ok));
  }, []);

  const updateCharactersState = (next: WorkCharacter[]) => {
    setCharacters(next);
    charactersRef.current = next;
    const project = activeProjectRef.current;
    if (project) saveCharacters(project.id, next);
  };

  const updateStorylinesState = (next: WorkStoryline[]) => {
    setStorylines(next);
    storylinesRef.current = next;
    const project = activeProjectRef.current;
    if (project) saveStorylines(project.id, next);
  };

  const refreshModelConfigured = () => {
    void getModelConfigWithKey()
      .then((config) => setModelConfigured(Boolean(config.apiKey.trim())))
      .catch(() => setModelConfigured(false));
  };

  const openPanel = (mode: Exclude<DialogMode, "newnote">, owner: HTMLElement | null) => {
    if (mode === "works") {
      openWorksPanel(false, owner);
      return;
    }
    if (dialogModeRef.current === mode) {
      closePanel(true);
      return;
    }
    if (mode === "search" && focusModeRef.current) return;
    if (workbenchModalRef.current) closeWorkbench(false);
    closeMoreMenu(false);
    closeTypePopover(false);
    closeNewWorkPopover(false);
    if (mode === "search") {
      capture();
      setSearchInput("");
      setCommittedQuery("");
    } else {
      capture();
    }
    panelOwnerRef.current = owner;
    pendingNoteRef.current = null;
    setPendingNote(null);
    setSelectionPos(null);
    setPeek(null);
    setHandoffDismissed(true);
    setHandoffManualOpen(false);
    setChangePanelOpen(false);
    dialogModeRef.current = mode;
    setDialogMode(mode);
  };

  const refreshReports = (projectId: string, chapterId: number) => {
    const next = listSaveReports(projectId, chapterId);
    setReports(next);
    setActiveReportId((current) => (current && next.some((report) => report.id === current) ? current : next[0]?.id ?? null));
    setHandoffTick((tick) => tick + 1);
  };

  const navigate = (chapterId: number, target?: { start: number; end: number }) => {
    const project = activeProjectRef.current;
    if (!project) return;
    flushTitleEdit();
    if (!project.chapters.some((chapter) => chapter.id === chapterId)) return;
    const currentId = activeChapterRef.current;
    if (chapterId === currentId && !target) {
      editorRef.current?.focus({ preventScroll: true });
      return;
    }
    const pos = capture() ?? {
      start: editorRef.current?.selectionStart ?? 0,
      end: editorRef.current?.selectionEnd ?? 0,
      scrollTop: viewportRef.current?.scrollTop ?? 0,
    };
    const nextStack = [
      ...backStackRef.current,
      { projectId: project.id, chapterId: currentId, start: pos.start, end: pos.end, scrollTop: pos.scrollTop },
    ];
    backStackRef.current = nextStack;
    setBackStack(nextStack);
    closePanel(false);
    setHandoffDismissed(false);
    if (target) {
      const content = draftsRef.current[chapterId] ?? "";
      const start = Math.max(0, Math.min(content.length, target.start));
      const end = Math.max(start, Math.min(content.length, target.end));
      sessionPositionsRef.current.set(chapterId, { start, end, scrollTop: 0 });
      if (chapterId === currentId) {
        pendingRestoreRef.current = null;
        locate(start, end);
        return;
      }
      pendingRestoreRef.current = { projectId: project.id, chapterId, start, end, scrollTop: 0, focus: true, locate: true };
    } else {
      if (!sessionPositionsRef.current.has(chapterId)) {
        sessionPositionsRef.current.set(chapterId, { start: 0, end: 0, scrollTop: 0 });
      }
      const savedPos = sessionPositionsRef.current.get(chapterId) as SessionPosition;
      pendingRestoreRef.current = {
        projectId: project.id,
        chapterId,
        start: savedPos.start,
        end: savedPos.end,
        scrollTop: savedPos.scrollTop,
        focus: true,
      };
    }
    activeChapterRef.current = chapterId;
    setActiveChapterId(chapterId);
  };

  const locate = (start: number, end = start) => {
    const editor = editorRef.current;
    const viewport = viewportRef.current;
    if (!editor || !viewport) return;
    editor.focus({ preventScroll: true });
    const max = editor.value.length;
    const safeStart = Math.max(0, Math.min(max, start));
    const safeEnd = Math.max(safeStart, Math.min(max, end));
    editor.setSelectionRange(safeStart, safeEnd);
    resizeEditor();
    const [, y] = markerPoint(safeStart);
    const v = viewport.getBoundingClientRect();
    if (y < v.top + 82 || y > v.bottom - (focusModeRef.current ? 40 : 106)) {
      viewport.scrollBy(0, y - v.top - v.height * 0.45);
    }
    capture();
    updateProgress();
    updateSelection();
    updateDeckAutoHide();
    persistPositionNow();
  };

  const jumpToEvidence = (evidence: VersionEvidence, options: { pushStack?: boolean } = {}) => {
    const project = activeProjectRef.current;
    if (!project) return;
    if (!project.chapters.some((chapter) => chapter.id === evidence.chapterId)) {
      setNotice("来源章节当前不可用。");
      return;
    }
    const content = draftsRef.current[evidence.chapterId] ?? "";
    let offset = evidence.offset;
    if (content.slice(offset, offset + evidence.excerpt.length) !== evidence.excerpt) {
      offset = evidence.excerpt ? content.indexOf(evidence.excerpt) : -1;
    }
    if (offset < 0) {
      navigate(evidence.chapterId);
      setNotice("原文位置已变化，已跳转到对应章节。");
      return;
    }
    const target = { start: offset, end: offset + evidence.excerpt.length };
    if (evidence.chapterId === activeChapterRef.current && !options.pushStack) {
      locate(target.start, target.end);
    } else {
      navigate(evidence.chapterId, target);
    }
  };

  const goBack = () => {
    const stack = [...backStackRef.current];
    const target = stack.pop();
    if (!target) return;
    backStackRef.current = stack;
    setBackStack(stack);
    capture();
    const project = projectsRef.current.find((item) => item.id === target.projectId);
    if (!project) return;
    sessionPositionsRef.current.set(target.chapterId, {
      start: target.start,
      end: target.end,
      scrollTop: target.scrollTop,
    });
    pendingRestoreRef.current = { ...target, focus: true };
    closePanel(false);
    if (target.projectId !== activeProjectIdRef.current) {
      saveActiveProjectId(target.projectId);
      setActiveProjectId(target.projectId);
    } else if (target.chapterId !== activeChapterRef.current) {
      setActiveChapterId(target.chapterId);
    } else {
      // Same chapter: apply the restored position immediately.
      sessionPositionsRef.current.set(target.chapterId, {
        start: target.start,
        end: target.end,
        scrollTop: target.scrollTop,
      });
      locate(target.start, target.end);
      viewportRef.current!.scrollTop = target.scrollTop;
      capture();
    }
  };

  const switchProject = (projectId: string, options: { focusStart?: boolean } = {}) => {
    const project = projectsRef.current.find((item) => item.id === projectId);
    if (!project) return;
    closePanel(false);
    closeTypePopover(false);
    closeNewWorkPopover(false);
    if (projectId === activeProjectIdRef.current) {
      editorRef.current?.focus({ preventScroll: true });
      return;
    }
    capture();
    persistPositionNow();
    persistDraftNow();
    backStackRef.current = [];
    setBackStack([]);
    pendingRestoreRef.current = null;
    setHandoffDismissed(false);
    setHandoffManualOpen(false);
    setChangePanelOpen(false);
    setPeek(null);
    window.clearTimeout(chapterUndoTimerRef.current);
    chapterUndoTimerRef.current = 0;
    chapterUndoRef.current = null;
    setChapterUndoToast(null);
    saveActiveProjectId(projectId);
    if (options.focusStart) {
      const chapterId = project.chapters[0]?.id ?? 0;
      sessionPositionsRef.current.set(chapterId, { start: 0, end: 0, scrollTop: 0 });
      pendingRestoreRef.current = {
        projectId: project.id,
        chapterId,
        start: 0,
        end: 0,
        scrollTop: 0,
        focus: true,
      };
    }
    setActiveProjectId(projectId);
  };

  const openSearchFromKeyboard = () => {
    if (focusModeRef.current) return;
    const origin = document.activeElement;
    openPanel("search", origin instanceof HTMLElement ? origin : editorRef.current);
  };

  const newNote = () => {
    if (composingRef.current || focusModeRef.current) return;
    const editor = editorRef.current;
    if (!editor || editor.selectionStart === editor.selectionEnd) return;
    if (workbenchModalRef.current) closeWorkbench(false);
    closeMoreMenu(false);
    closeTypePopover(false);
    closeNewWorkPopover(false);
    if (dialogModeRef.current) closePanel(false);
    setChangePanelOpen(false);
    setHandoffDismissed(true);
    setHandoffManualOpen(false);
    capture();
    const pending: PendingNote = {
      chapterId: activeChapterRef.current,
      start: editor.selectionStart,
      end: editor.selectionEnd,
      quote: editor.value.slice(editor.selectionStart, editor.selectionEnd),
    };
    pendingNoteRef.current = pending;
    setPendingNote(pending);
    setNoteText("");
    panelOwnerRef.current = editor;
    setSelectionPos(null);
    setPeek(null);
    dialogModeRef.current = "newnote";
    setDialogMode("newnote");
  };

  const submitNote = (event: FormEvent) => {
    event.preventDefault();
    const text = noteTextRef.current.trim();
    const pending = pendingNoteRef.current;
    const project = activeProjectRef.current;
    if (!text || !pending || !project) return;
    const note: WhiteNote = {
      ...pending,
      id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      text,
      createdAt: new Date().toISOString(),
    };
    const next = [...notesRef.current, note];
    notesRef.current = next;
    setNotes(next);
    try {
      saveWhiteNotes(project.id, next);
    } catch {
      /* ignore */
    }
    closePanel(true);
  };

  const deleteNote = (id: string) => {
    const project = activeProjectRef.current;
    if (!project) return;
    const next = notesRef.current.filter((note) => note.id !== id);
    notesRef.current = next;
    setNotes(next);
    try {
      saveWhiteNotes(project.id, next);
    } catch {
      /* ignore */
    }
  };

  const locateNote = (note: WhiteNote) => {
    closePanel(false);
    locate(note.start, note.end);
  };

  const toggleFocus = () => {
    const editor = editorRef.current;
    const viewport = viewportRef.current;
    const liveSnapshot = {
      start: editor?.selectionStart ?? 0,
      end: editor?.selectionEnd ?? 0,
      scrollTop: viewport?.scrollTop ?? 0,
    };
    capture();
    setPeek(null);
    setSelectionPos(null);
    const entering = !focusModeRef.current;
    let snapshot = liveSnapshot;
    if (entering) {
      if (dialogModeRef.current) closePanel(false);
      if (workbenchModalRef.current) closeWorkbench(false);
      closeMoreMenu(false);
      closeTypePopover(false);
      closeNewWorkPopover(false);
      if (workSettingsRef.current.focusHideOverlays !== false) {
        setChangePanelOpen(false);
        setHandoffDismissed(true);
        setHandoffManualOpen(false);
      }
      focusSnapshotRef.current = {
        projectId: activeProjectIdRef.current,
        chapterId: activeChapterRef.current,
        ...liveSnapshot,
      };
    } else if (
      focusSnapshotRef.current &&
      focusSnapshotRef.current.projectId === activeProjectIdRef.current &&
      focusSnapshotRef.current.chapterId === activeChapterRef.current
    ) {
      const { start, end, scrollTop } = focusSnapshotRef.current;
      snapshot = { start, end, scrollTop };
    }
    if (!entering) focusSnapshotRef.current = null;
    const next = entering;
    focusModeRef.current = next;
    setFocusMode(next);
    pendingRestoreRef.current = {
      projectId: activeProjectIdRef.current,
      chapterId: activeChapterRef.current,
      ...snapshot,
      focus: true,
    };
    if (!next) setDeckAutoHidden(false);
    // Force the restore layout effect to run even though the chapter id is unchanged.
    setRestoreTick((tick) => tick + 1);
  };

  const saveNow = async (options: { showPanel?: boolean; silent?: boolean; manual?: boolean } = {}) => {
    const showPanel = options.showPanel ?? true;
    const silent = options.silent ?? false;
    const manual = options.manual ?? true;
    const project = activeProjectRef.current;
    const chapterId = activeChapterRef.current;
    if (!project) return;
    const chapter = project.chapters.find((item) => item.id === chapterId);
    if (!chapter) {
      if (!silent) setNotice("请先添加一个章节。");
      return;
    }
    if (savingRef.current) return;
    const content = editorValue();
    const existingSaved = readSavedChapters(project.id);
    const previous = existingSaved.find((item) => item.id === chapterId);
    const previousTime = previous ? Date.parse(previous.savedAt) : 0;
    const nextChapter: SavedChapter = {
      id: chapterId,
      title: chapter.title,
      content,
      savedAt: new Date(Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0)).toISOString(),
    };
    const nextSaved = [...existingSaved.filter((item) => item.id !== chapterId), nextChapter].sort((a, b) => a.id - b.id);
    const words = count(content);
    savingRef.current = true;
    try {
      await saveSavedChapter(project.id, project.title, nextChapter);
      saveSavedChapters(project.id, nextSaved);
      if (manual && (!previous || previous.content !== content)) {
        recordManualSnapshot(project.id, chapterId, chapter.title, content, "手动保存");
      }
      const nextProjects = readProjects().map((item) =>
        item.id !== project.id
          ? item
          : {
              ...item,
              chapters: item.chapters.map((entry) =>
                entry.id !== chapterId
                  ? entry
                  : { ...entry, words: words.toLocaleString("zh-CN"), status: "ready" as const },
              ),
            },
      );
      saveProjects(nextProjects);
      projectsRef.current = nextProjects;
      setProjects(nextProjects);
      savedChaptersRef.current = nextSaved;
      setSavedChapters(nextSaved);
      draftsRef.current = { ...draftsRef.current, [chapterId]: content };
      persistDraftNow();
      capture();
      persistPositionNow();
      if (showPanel) setChangePanelOpen(true);
      const config = await getModelConfigWithKey();
      const report = await recordChapterSave(project.id, previous, nextChapter);
      setActiveReportId(report.id);
      refreshReports(project.id, chapterId);
      void analyzeSaveReport(project.id, previous, nextChapter, config, undefined)
        .catch((error) => console.error("无法完成本章变化提取", error))
        .finally(() => refreshReports(project.id, chapterId));
      if (!silent) setNotice("已保存到本机。");
    } catch (error) {
      if (!silent) setNotice(`保存失败，正文仍在编辑器中：${error instanceof Error ? error.message : "未知错误"}`);
    } finally {
      savingRef.current = false;
    }
  };

  saveNowRef.current = saveNow;

  const resolveChange = async (reportId: string, changeId: string, action: "confirm" | "ignore") => {
    const project = activeProjectRef.current;
    if (!project) return;
    await resolveInboxChange(project.id, reportId, changeId, { type: action });
    refreshReports(project.id, activeChapterRef.current);
    setNotice(action === "confirm" ? "已确认，将进入下一章 AI 上下文。" : "已忽略，不进入 AI 上下文。");
  };

  const continueWithHandoff = async () => {
    const project = activeProjectRef.current;
    if (!project || aiBusy) return;
    const config = await getModelConfigWithKey();
    if (!config.apiKey.trim()) {
      setNotice("请先在设置中配置模型与 API Key。");
      return;
    }
    setAiBusy(true);
    try {
      const continuation = await generateNovelContinuation(config, editorValue(), {
        project,
        chapters: savedChaptersRef.current,
        analysis: readStoryAnalysis(project.id),
        library: [],
        skills: [],
      });
      const previous = editorValue();
      const next = `${previous}${previous.trim() ? "\n\n" : ""}${continuation.trim()}`;
      const editor = editorRef.current;
      if (editor) {
        editor.value = next;
        const max = next.length;
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(max, max);
      }
      commitInput(next);
      persistDraftNow();
      persistPositionNow();
      setNotice("已将模型续写插入正文，可继续编辑或保存。");
    } catch (error) {
      setNotice(`续写失败：${error instanceof Error ? error.message : "未知错误"}`);
    } finally {
      setAiBusy(false);
    }
  };

  const jumpSearch = (match: SearchMatch) => {
    closePanel(false);
    navigate(match.chapterId, match.matchTitle ? { start: 0, end: 0 } : { start: match.start, end: match.end });
  };

  const endPeek = () => setPeek(null);

  const segmentAt = (clientX: number) => {
    const track = trackRef.current;
    if (!track) return { chapterId: activeChapterRef.current, index: 0, pct: 0 };
    const r = track.getBoundingClientRect();
    const buttons = Array.from(track.querySelectorAll<HTMLButtonElement>(".segment"));
    const pct = Math.min(99.9, Math.max(0, ((clientX - r.left) / r.width) * 100));
    let index = buttons.findIndex((button) => clientX <= button.getBoundingClientRect().right);
    if (index < 0) index = Math.max(0, buttons.length - 1);
    const chapterId = Number(buttons[index]?.dataset.chapter);
    return { chapterId, index, pct };
  };

  const showPeekFor = (index: number, pct: number, keyboard: boolean, mode: PeekState["mode"]) => {
    setPeek({ index, pct, keyboard, mode });
  };

  const segmentPreview = (index: number, keyboard: boolean, mode: PeekState["mode"], button?: HTMLButtonElement | null) => {
    const track = trackRef.current;
    const project = activeProjectRef.current;
    if (!track || !project) return;
    const buttons = Array.from(track.querySelectorAll<HTMLButtonElement>(".segment"));
    const target = button ?? buttons[index];
    if (!target) return;
    const r = track.getBoundingClientRect();
    const b = target.getBoundingClientRect();
    const pct = Math.min(99.9, Math.max(0, ((b.left + b.width / 2 - r.left) / r.width) * 100));
    showPeekFor(index, pct, keyboard, mode);
  };

  const handleTrackPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (composingRef.current || !event.isPrimary || event.button !== 0) return;
    const target = event.target as Element;
    if (!target.closest(".segment")) return;
    event.preventDefault();
    ignoreHoverRef.current = true;
    capture();
    setSelectionPos(null);
    const track = trackRef.current;
    if (!track) return;
    track.setPointerCapture(event.pointerId);
    const gesture: Gesture = {
      id: event.pointerId,
      x: event.clientX,
      drag: false,
      timer: window.setTimeout(() => {
        const current = gestureRef.current;
        if (!current) return;
        current.drag = true;
        const hit = segmentAt(current.x);
        showPeekFor(hit.index, hit.pct, false, "hold");
      }, 245),
    };
    gestureRef.current = gesture;
  };

  const handleTrackPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || event.pointerId !== gesture.id) return;
    if (Math.abs(event.clientX - gesture.x) > 5) gesture.drag = true;
    if (gesture.drag) {
      const hit = segmentAt(event.clientX);
      showPeekFor(hit.index, hit.pct, false, "hold");
    }
  };

  const finishGesture = (event: ReactPointerEvent<HTMLDivElement>, tap: boolean) => {
    const gesture = gestureRef.current;
    if (!gesture || event.pointerId !== gesture.id) return;
    const didDrag = gesture.drag;
    window.clearTimeout(gesture.timer);
    gestureRef.current = null;
    setPeek(null);
    if (tap && !didDrag) {
      const hit = segmentAt(event.clientX);
      if (hit.chapterId) navigate(hit.chapterId);
    }
  };

  const handleTrackKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const target = event.target as Element;
    const project = activeProjectRef.current;
    if (!project) return;
    const addButton = target.closest<HTMLButtonElement>(".add-chapter-btn, .add-chapter-pill");
    const buttons = Array.from(trackRef.current?.querySelectorAll<HTMLButtonElement>(".segment") ?? []);
    if (addButton) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        endPeek();
        createNewChapter();
      } else if (event.key === "ArrowLeft" || event.key === "Home") {
        event.preventDefault();
        const nextButton =
          event.key === "Home" ? buttons[0] : buttons[buttons.length - 1];
        nextButton?.focus({ preventScroll: true });
        if (nextButton) segmentPreview(buttons.indexOf(nextButton), true, "keyboard", nextButton);
      } else if (event.key === "ArrowRight" || event.key === "End") {
        event.preventDefault();
      } else if (event.key === "Escape") {
        event.preventDefault();
        endPeek();
        editorRef.current?.focus({ preventScroll: true });
      }
      return;
    }
    const button = target.closest<HTMLButtonElement>(".segment");
    if (!button) return;
    const index = Number(button.dataset.chapter);
    const chapterIndex = project.chapters.findIndex((chapter) => chapter.id === index);
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "ArrowRight" && chapterIndex >= project.chapters.length - 1) {
        endPeek();
        trackRef.current?.querySelector<HTMLButtonElement>(".add-chapter-btn, .add-chapter-pill")?.focus({ preventScroll: true });
        return;
      }
      const nextIndex =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? project.chapters.length - 1
            : Math.min(project.chapters.length - 1, Math.max(0, chapterIndex + (event.key === "ArrowRight" ? 1 : -1)));
      const nextButton = trackRef.current?.querySelector<HTMLButtonElement>(`.segment[data-chapter="${project.chapters[nextIndex]?.id}"]`);
      nextButton?.focus({ preventScroll: true });
      if (nextButton) segmentPreview(nextIndex, true, "keyboard", nextButton);
    } else if (event.key === " ") {
      event.preventDefault();
      if (event.repeat) return;
      spacePreviewRef.current = true;
      segmentPreview(chapterIndex, true, "keyboard", button);
    } else if (event.key === "Escape") {
      event.preventDefault();
      endPeek();
      editorRef.current?.focus({ preventScroll: true });
    } else if (event.key === "Enter") {
      event.preventDefault();
      endPeek();
      navigate(index);
    }
  };

  const toggleHandoffManual = () => {
    if (focusModeRef.current) return;
    if (!activeProjectRef.current || activeProjectRef.current.chapters.length < 2) {
      setNotice("第一章没有上一章前情。");
      return;
    }
    if (handoffOpenRef.current) {
      setHandoffDismissed(true);
      setHandoffManualOpen(false);
      return;
    }
    if (dialogModeRef.current) closePanel(false);
    if (workbenchModalRef.current) closeWorkbench(false);
    closeMoreMenu(false);
    closeTypePopover(false);
    closeNewWorkPopover(false);
    setChangePanelOpen(false);
    setHandoffDismissed(false);
    setHandoffManualOpen(true);
  };

  const positionTypeAnchor = useCallback(() => {
    if (focusModeRef.current) return;
    const vw = window.innerWidth;
    if (vw <= 1000) {
      setAnchorLeft((prev) => (prev === null ? prev : null));
      return;
    }
    const sr = sheetRef.current?.getBoundingClientRect();
    if (!sr) return;
    const left = Math.round(Math.min(vw - 36 - 12, Math.max(12, sr.right - 18)));
    setAnchorLeft((prev) => (prev === left ? prev : left));
  }, []);

  // actionsRef provides stable access for global listeners without stale closures.
  const actionsRef = useRef({
    closePanel,
    openSearchFromKeyboard,
    newNote,
    toggleFocus,
    saveNow,
    navigate,
    goBack,
    persistPositionNow,
    persistDraftNow,
    capture,
    updateProgress,
    updateSelection,
    updateDeckAutoHide,
    positionPanel,
    closeMoreMenu,
    openWorkbench,
    closeWorkbench,
    openWorksPanel,
    toggleMoreMenu,
    toggleHandoffManual,
    toggleTypePopover,
    openTypePopover,
    closeTypePopover,
    openNewWorkPopover,
    closeNewWorkPopover,
    positionTypeAnchor,
    historyButton: () => historyButtonRef.current,
  });
  actionsRef.current = {
    closePanel,
    openSearchFromKeyboard,
    newNote,
    toggleFocus,
    saveNow,
    navigate,
    goBack,
    persistPositionNow,
    persistDraftNow,
    capture,
    updateProgress,
    updateSelection,
    updateDeckAutoHide,
    positionPanel,
    closeMoreMenu,
    openWorkbench,
    closeWorkbench,
    openWorksPanel,
    toggleMoreMenu,
    toggleHandoffManual,
    toggleTypePopover,
    openTypePopover,
    closeTypePopover,
    openNewWorkPopover,
    closeNewWorkPopover,
    positionTypeAnchor,
    historyButton: () => historyButtonRef.current,
  };

  // Initial storage boot + demo seed.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const location = await initializePersistentStorage();
        if (cancelled) return;
        await migrateModelSecrets();
        if (cancelled) return;
        refreshModelConfigured();
        setStorageFallback(location.mode === "browser" && !testLocalStorage());
        const seeded = await ensureWhiteWorkspace();
        if (cancelled) return;
        setProjects(seeded.projects);
        projectsRef.current = seeded.projects;
        activeProjectIdRef.current = seeded.activeProjectId;
        setActiveProjectId(seeded.activeProjectId);
        setReady(true);
      } catch (error) {
        if (cancelled) return;
        const fallbackProjects = readProjects();
        setProjects(fallbackProjects);
        projectsRef.current = fallbackProjects;
        const id = readActiveProjectId(fallbackProjects);
        activeProjectIdRef.current = id;
        setActiveProjectId(id);
        setReady(true);
        setNotice(`本地作品库未启动，将使用兼容模式：${error instanceof Error ? error.message : "未知错误"}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load the active work's drafts, notes, chapter, caret/selection and scroll.
  useLayoutEffect(() => {
    if (!ready || !activeProjectId) return;
    const project = projectsRef.current.find((item) => item.id === activeProjectId);
    if (!project) return;
    const saved = readSavedChapters(project.id);
    const storedDrafts = readWhiteDrafts(project.id);
    const map: Record<number, string> = {};
    for (const chapter of project.chapters) {
      const key = String(chapter.id);
      map[chapter.id] =
        storedDrafts[key] ??
        saved.find((item) => item.id === chapter.id)?.content ??
        (project.id === "demo-project" && chapter.id === 1 ? initialDraft : "");
    }
    draftsRef.current = map;
    setDrafts(map);
    savedChaptersRef.current = saved;
    setSavedChapters(saved);
    notesRef.current = readWhiteNotes(project.id);
    setNotes(notesRef.current);
    ensureWorkbenchSeeds(project, (chapterId) => map[chapterId] ?? "");
    charactersRef.current = readCharacters(project.id);
    setCharacters(charactersRef.current);
    storylinesRef.current = readStorylines(project.id);
    setStorylines(storylinesRef.current);
    const settings = readWritingSettings(project.id);
    workSettingsRef.current = settings;
    setWorkSettings(settings);
    setTypography(readTypographySettings(project.id));
    setCharacterConflicts(readCharacterConflicts(project.id));
    setStorylineConflicts(readStorylineConflicts(project.id));
    setActiveSession(ensureActiveSession(project.id, project.chapters.map((chapter) => chapter.id), map));
    setHandoffManualOpen(false);
    setVersionUndo(null);
    versionUndoRef.current = null;
    titleCommittedRef.current = true;
    setTitleEditing(false);
    setTitleDraft("");
    setBackStack([]);
    backStackRef.current = [];
    setChangePanelOpen(false);
    setPeek(null);
    setHandoffDismissed(false);
    setTitleCompact(false);
    compactRef.current = false;
    setDeckAutoHidden(false);

    const pending = pendingRestoreRef.current;
    let chapterId = project.chapters[0]?.id ?? 0;
    let restore: SessionPosition = { start: 0, end: 0, scrollTop: 0 };
    let focus = true;
    let shouldLocate = false;
    if (pending && pending.projectId === project.id && project.chapters.some((chapter) => chapter.id === pending.chapterId)) {
      chapterId = pending.chapterId;
      restore = { start: pending.start, end: pending.end, scrollTop: pending.scrollTop };
      focus = pending.focus ?? true;
      shouldLocate = pending.locate ?? false;
    } else {
      const stored = readWritingPosition(project.id);
      if (stored && project.chapters.some((chapter) => chapter.id === stored.chapterId)) {
        chapterId = stored.chapterId;
        const text = map[chapterId] ?? "";
        const start = Math.max(0, Math.min(text.length, Math.trunc(Number.isFinite(stored.cursorOffset) ? stored.cursorOffset : 0)));
        const hasRange = Number.isFinite(stored.selectionEnd) && stored.selectionEnd !== stored.cursorOffset;
        const end = hasRange
          ? Math.max(start, Math.min(text.length, Math.trunc(stored.selectionEnd as number)))
          : start;
        restore = {
          start,
          end,
          scrollTop: Math.max(0, Number.isFinite(stored.scrollTop) ? stored.scrollTop : 0),
        };
      }
    }
    pendingRestoreRef.current = null;
    sessionPositionsRef.current = new Map([[chapterId, restore]]);
    pendingRestoreRef.current = {
      projectId: project.id,
      chapterId,
      ...restore,
      focus,
      locate: shouldLocate,
    };
    activeChapterRef.current = chapterId;
    setActiveChapterId(chapterId);
    const nextReports = listSaveReports(project.id, chapterId);
    setReports(nextReports);
    setActiveReportId(nextReports[0]?.id ?? null);
    setHandoffTick((tick) => tick + 1);
    setRestoreTick((tick) => tick + 1);
  }, [ready, activeProjectId]);

  // Paint the chapter textarea, restore selection/scroll and focus after chapter/project changes.
  useLayoutEffect(() => {
    if (!ready || !activeProject) return;
    const pending = pendingRestoreRef.current;
    const editor = editorRef.current;
    const viewport = viewportRef.current;
    if (!editor || !viewport) return;
    const chapterId = activeChapterRef.current;
    const chapterDraft = draftsRef.current[chapterId] ?? "";
    suppressRef.current = true;
    if (editor.value !== chapterDraft) editor.value = chapterDraft;
    resizeEditor();
    const pos =
      pending && pending.chapterId === chapterId
        ? { start: pending.start, end: pending.end, scrollTop: pending.scrollTop }
        : sessionPositionsRef.current.get(chapterId) ?? { start: 0, end: 0, scrollTop: 0 };
    const max = chapterDraft.length;
    const start = Math.max(0, Math.min(max, pos.start));
    const end = Math.max(start, Math.min(max, pos.end));
    if (pending?.focus !== false) editor.focus({ preventScroll: true });
    editor.setSelectionRange(start, end);
    viewport.scrollTop = Math.max(0, pos.scrollTop);
    resizeEditor();
    viewport.scrollTop = Math.max(0, pos.scrollTop);
    suppressRef.current = false;
    if (pending?.locate) {
      const [, y] = markerPoint(start);
      const v = viewport.getBoundingClientRect();
      if (y < v.top + 82 || y > v.bottom - (focusModeRef.current ? 40 : 106)) {
        viewport.scrollBy(0, y - v.top - v.height * 0.45);
      }
    }
    pendingRestoreRef.current = null;
    updateProgress();
    updateSelection();
    updateDeckAutoHide();
    if (activeProject.id) safeWritePosition(activeProject.id, {
      chapterId,
      cursorOffset: start,
      scrollTop: viewport.scrollTop,
      ...(end !== start ? { selectionEnd: end } : {}),
    });
    sessionPositionsRef.current.set(chapterId, { start, end, scrollTop: viewport.scrollTop });
  }, [ready, activeProjectId, activeChapterId, restoreTick]);

  useLayoutEffect(() => {
    if (!ready) return;
    const viewport = viewportRef.current;
    const scrollTop = viewport?.scrollTop ?? 0;
    resizeEditor();
    if (viewport) viewport.scrollTop = scrollTop;
    updateSelection();
    positionTypeAnchor();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typography, ready, activeProjectId, activeChapterId]);

  useEffect(() => {
    if (!ready) return;
    const onResize = () => {
      positionTypeAnchor();
      window.requestAnimationFrame(() => positionTypeAnchor());
    };
    window.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        positionTypeAnchor();
        window.requestAnimationFrame(() => positionTypeAnchor());
      });
      if (sheetRef.current) observer.observe(sheetRef.current);
      if (viewportRef.current) observer.observe(viewportRef.current);
    }
    return () => {
      window.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, [ready, positionTypeAnchor]);

  // Subscribe to serial handoff updates for the active project.
  useEffect(() => {
    if (!ready || !activeProjectId) return;
    const refresh = () => refreshReports(activeProjectIdRef.current, activeChapterRef.current);
    refresh();
    const unsubscribe = subscribeSerialHandoff(activeProjectId, refresh);
    return unsubscribe;
  }, [ready, activeProjectId]);

  // Reset dismissed handoff whenever the cursor leaves the chapter start / blank condition.
  const isBlank = draft.trim().length === 0;
  const atChapterStart = progress.start === 0 && progress.end === 0;
  const handoffEligible = Boolean(activeProject && activeIndex > 0 && (atChapterStart || isBlank));
  useEffect(() => {
    if (!handoffEligible) setHandoffDismissed(false);
  }, [handoffEligible, activeChapterId]);

  useEffect(() => {
    if (!titleEditing) return;
    const input = titleInputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.select();
    setTitleFocused(true);
  }, [titleEditing, titleEditTick]);

  // Focus for dialog content and panel positioning.
  useLayoutEffect(() => {
    if (!dialogMode) return;
    if (dialogMode === "search") {
      const timer = window.setTimeout(() => searchInputRef.current?.focus({ preventScroll: true }), 0);
      return () => window.clearTimeout(timer);
    }
    if (dialogMode === "newnote") {
      const timer = window.setTimeout(() => noteInputRef.current?.focus({ preventScroll: true }), 0);
      return () => window.clearTimeout(timer);
    }
    positionPanel();
    if (dialogMode === "works" && worksFocusSignal > 0) {
      const timer = window.setTimeout(
        () => document.querySelector<HTMLElement>("#import-drop")?.focus({ preventScroll: true }),
        0,
      );
      return () => window.clearTimeout(timer);
    }
    const first = panelRef.current?.querySelector<HTMLElement>(".result");
    if (first) first.focus({ preventScroll: true });
    return undefined;
  }, [dialogMode]);

  useEffect(() => {
    if (!dialogMode || dialogMode === "search") return;
    positionPanel();
  }, [dialogMode, notes.length, activeProjectId, activeChapterId, reports.length]);

  // Notice auto-dismiss.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Global keyboard shortcuts, outside-click closing, selection, scroll & resize listeners.
  useEffect(() => {
    const isAppShortcut = (event: KeyboardEvent) => {
      if (!event.metaKey) return false;
      const code = event.code;
      if (event.altKey) return code === "ArrowDown" || code === "KeyA" || code === "KeyN";
      if (event.shiftKey) {
        return ["KeyI", "KeyE", "KeyH", "KeyT", "KeyC", "KeyL", "KeyX", "KeyO", "KeyP", "KeyN"].includes(code);
      }
      return ["KeyF", "KeyS", "Slash", "Comma"].includes(code);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || composingRef.current || event.keyCode === 229) return;
      const actions = actionsRef.current;
      const focus = focusModeRef.current;
      const shortcut = isAppShortcut(event);
      if (workbenchModalRef.current) {
        if (event.key === "Escape") return;
        if (!shortcut) return;
        actions.closeWorkbench(false);
      }
      if (moreOpenRef.current) {
        if (event.key === "Escape") {
          event.preventDefault();
          actions.closeMoreMenu(true);
          return;
        }
        if (!shortcut) return;
        actions.closeMoreMenu(false);
      }
      if (dialogModeRef.current) {
        if (event.key === "Escape") {
          event.preventDefault();
          actions.closePanel(true);
          return;
        }
        if (!shortcut) return;
        actions.closePanel(false);
      }
      if (event.metaKey) {
        if (!event.altKey && !event.shiftKey && event.code === "KeyF") {
          if (focus) return;
          event.preventDefault();
          actions.openSearchFromKeyboard();
          return;
        }
        if (!event.altKey && !event.shiftKey && event.code === "KeyS") {
          event.preventDefault();
          actions.capture();
          void actions.saveNow({ showPanel: true, manual: true });
          return;
        }
        if (!event.altKey && event.shiftKey && event.code === "KeyI") {
          if (focus) return;
          event.preventDefault();
          actions.toggleHandoffManual();
          return;
        }
        if (event.altKey && !event.shiftKey && event.code === "ArrowDown") {
          if (focus) return;
          event.preventDefault();
          trackRef.current?.querySelector<HTMLButtonElement>('.segment[aria-current="true"]')?.focus({ preventScroll: true });
          return;
        }
        if (event.altKey && !event.shiftKey && event.code === "KeyA") {
          event.preventDefault();
          actions.newNote();
          return;
        }
        if (event.altKey && !event.shiftKey && event.code === "KeyN") {
          if (focus) return;
          event.preventDefault();
          if (newWorkOpenRef.current) document.querySelector<HTMLInputElement>("#nw-input")?.focus({ preventScroll: true });
          else actions.openNewWorkPopover();
          return;
        }
        if (!event.altKey && event.shiftKey && event.code === "KeyE") {
          event.preventDefault();
          actions.toggleFocus();
          return;
        }
        if (!focus) {
          if (!event.altKey && !event.shiftKey && event.code === "Slash") {
            event.preventDefault();
            actions.toggleMoreMenu();
            return;
          }
          if (!event.altKey && !event.shiftKey && event.code === "Comma") {
            event.preventDefault();
            actions.openWorkbench("settings", moreButtonRef.current);
            return;
          }
          if (!event.altKey && event.shiftKey) {
            if (event.code === "KeyH") {
              event.preventDefault();
              actions.openWorkbench("versions", actions.historyButton(), { chapterId: activeChapterRef.current });
              return;
            }
            if (event.code === "KeyT") {
              event.preventDefault();
              actions.openWorkbench("sessions", moreButtonRef.current);
              return;
            }
            if (event.code === "KeyC") {
              event.preventDefault();
              actions.openWorkbench("characters", moreButtonRef.current);
              return;
            }
            if (event.code === "KeyL") {
              event.preventDefault();
              actions.openWorkbench("storylines", moreButtonRef.current);
              return;
            }
            if (event.code === "KeyP") {
              if (focus) return;
              event.preventDefault();
              actions.toggleTypePopover();
              return;
            }
            if (event.code === "KeyN") {
              if (focus) return;
              event.preventDefault();
              actions.closeTypePopover(false);
              createNewChapter();
              return;
            }
            if (event.code === "KeyX") {
              event.preventDefault();
              actions.openWorkbench("export", moreButtonRef.current, { projectId: activeProjectIdRef.current });
              return;
            }
            if (event.code === "KeyO") {
              event.preventDefault();
              actions.openWorksPanel(true, workButtonRef.current);
              return;
            }
          }
        }
      }
      if (event.key === "Escape") {
        const selectionVisible = Boolean(selectionBarRef.current && !selectionBarRef.current.hidden);
        if (event.target === editorRef.current && selectionVisible) {
          setSelectionPos(null);
          return;
        }
        if (focusModeRef.current) {
          event.preventDefault();
          actions.toggleFocus();
          return;
        }
        if (gestureRef.current || spacePreviewRef.current || document.querySelector(".peek")) {
          event.preventDefault();
          gestureRef.current = null;
          spacePreviewRef.current = false;
          setPeek(null);
          return;
        }
      }
    };

    const onOutsidePointer = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (moreOpenRef.current && !target.closest("#more-wrap") && !target.closest("#more-menu")) {
        actionsRef.current.closeMoreMenu(false);
      }
      if (target.closest("#new-work-seg, #new-work-popover, #type-anchor, #type-popover")) return;
      const mode = dialogModeRef.current;
      if (!mode || mode === "search") return;
      if (panelRef.current?.contains(target)) return;
      if (target.closest("[data-panel-trigger]")) return;
      actionsRef.current.closePanel(true);
      if (!target.closest("input, textarea, button, a, select, [contenteditable='true']")) {
        event.preventDefault();
      }
    };

    const onSelectionChange = () => {
      if (suppressRef.current || composingRef.current) return;
      if (document.activeElement !== editorRef.current) return;
      const actions = actionsRef.current;
      actions.capture();
      actions.updateProgress();
      actions.updateSelection();
      actions.updateDeckAutoHide();
    };

    const onResize = () => {
      const actions = actionsRef.current;
      setPeek(null);
      resizeEditor();
      actions.capture();
      actions.updateProgress();
      actions.updateSelection();
      actions.positionPanel();
      actions.positionTypeAnchor();
      window.requestAnimationFrame(() => actionsRef.current.positionTypeAnchor());
    };

    const onPointerMove = (event: PointerEvent) => {
      const deck = deckRef.current;
      if (!deck) return;
      const rect = deck.getBoundingClientRect();
      const moreRect = document.getElementById("more-wrap")?.getBoundingClientRect();
      const inMore = Boolean(
        moreRect &&
          event.clientX >= moreRect.left - 10 &&
          event.clientX <= moreRect.right + 10 &&
          event.clientY >= moreRect.top - 10 &&
          event.clientY <= moreRect.bottom + 10,
      );
      const inZone =
        inMore ||
        (event.clientX >= rect.left - 24 &&
          event.clientX <= rect.right + 24 &&
          event.clientY >= rect.top - 16 &&
          event.clientY <= window.innerHeight) ||
        (event.clientY >= window.innerHeight - 112 &&
          event.clientX >= window.innerWidth / 2 - 360 &&
          event.clientX <= window.innerWidth / 2 + 360);
      if (inZone !== deckHoveredRef.current) {
        deckHoveredRef.current = inZone;
        setDeckHovered(inZone);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " " && spacePreviewRef.current) {
        spacePreviewRef.current = false;
        setPeek(null);
      }
    };

    const onPageHide = () => {
      actionsRef.current.capture();
      actionsRef.current.persistDraftNow();
      actionsRef.current.persistPositionNow();
      const project = activeProjectRef.current;
      const session = activeSessionRef.current;
      if (project && session) persistActiveSession(project.id, session);
    };

    const onWindowBlur = () => setWindowFocused(false);
    const onWindowFocus = () => setWindowFocused(true);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onOutsidePointer);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("focus", onWindowFocus);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onOutsidePointer);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
    };
  }, []);

  const deckCollapsed = deckAutoHidden && !deckHovered && !deckFocused && !moreFocusHold && !moreOpen && !focusMode;

  const handoff = useMemo(() => {
    if (!activeProject || activeIndex <= 0 || (!handoffEligible && !handoffManualOpen)) return null;
    void handoffTick;
    try {
      return readWritingHandoff(activeProject, activeChapterId, draft);
    } catch {
      return null;
    }
  }, [activeProject, activeChapterId, draft, handoffEligible, handoffManualOpen, handoffTick, savedChapters, activeIndex]);

  const handoffEntries = useMemo<HandoffEntry[]>(() => {
    if (!handoff || !activeProject || activeIndex < 0) return [];
    const entries: HandoffEntry[] = [];
    for (const fact of handoff.facts) {
      if (entries.length >= 3) break;
      const evidence = fact.evidence?.[0];
      entries.push({
        id: `fact-${fact.id}`,
        label: "已确认前情",
        title: fact.title,
        detail: fact.detail,
        evidence: evidence as VersionEvidence | undefined,
      });
    }
    for (const thread of handoff.dueForeshadowing) {
      if (entries.length >= 3) break;
      entries.push({
        id: `thread-${thread.id}`,
        label: "待回收伏笔",
        title: thread.title,
        detail: "本章预计回应的伏笔线索。",
        evidence: (thread.latestMention ?? thread.planted) as VersionEvidence,
      });
    }
    if (entries.length < 3) {
      const earlier = activeProject.chapters.slice(0, activeIndex).reverse();
      for (const chapter of earlier) {
        if (entries.length >= 3) break;
        if (entries.some((entry) => entry.evidence?.chapterId === chapter.id)) continue;
        const content = draftsRef.current[chapter.id] ?? "";
        const paragraphs = content
          .split(/\n\s*\n/u)
          .map((part) => part.trim())
          .filter(Boolean);
        const last = paragraphs[paragraphs.length - 1] ?? "";
        const plain = last.replace(/^　　/, "");
        if (!plain) continue;
        const excerpt = Array.from(plain).slice(0, 64).join("");
        const offset = Math.max(0, content.indexOf(excerpt));
        entries.push({
          id: `local-${chapter.id}`,
          label: "前情摘录",
          title: `第 ${activeProject.chapters.findIndex((item) => item.id === chapter.id) + 1} 章 · ${chapter.title}`,
          detail: excerpt,
          evidence: {
            chapterId: chapter.id,
            chapterTitle: chapter.title,
            excerpt,
            offset,
            savedAt: "",
          },
        });
      }
    }
    return entries;
  }, [handoff, activeProject, activeIndex]);

  const keepOverlays = focusMode && workSettings.focusHideOverlays === false;
  const showHandoff =
    ready &&
    Boolean(activeProject && activeIndex > 0) &&
    (handoffManualOpen || (workSettings.autoRecap !== false && handoffEligible && !handoffDismissed)) &&
    (!focusMode || keepOverlays) &&
    !dialogMode &&
    !changePanelOpen &&
    !workbenchModal &&
    !moreOpen &&
    !typeOpen &&
    !newWorkOpen;

  handoffOpenRef.current = showHandoff;

  const activeReport = reports.find((report) => report.id === activeReportId) ?? reports[0] ?? null;
  const confirmedCount = activeProject ? confirmedStoryFacts(activeProject.id).length : 0;

  const currentChaptersForTrack = activeProject?.chapters ?? [];
  const peekChapter = peek && activeProject ? activeProject.chapters[peek.index] : undefined;
  const peekDraft = peekChapter ? drafts[peekChapter.id] ?? "" : "";
  const peekText = peekDraft
    .split(/\n\s*\n/u)
    .filter((text) => text.trim())
    .slice(-2)
    .map((text) => text.trim())
    .join("\n");

  const beginSearchComposition = () => {
    composingRef.current = true;
  };
  const endSearchComposition = (event: ReactCompositionEvent<HTMLInputElement>) => {
    composingRef.current = false;
    setCommittedQuery(event.currentTarget.value);
  };
  const editorCompositionStart = () => {
    composingRef.current = true;
    setSelectionPos(null);
  };
  const editorCompositionEnd = (event: ReactCompositionEvent<HTMLTextAreaElement>) => {
    composingRef.current = false;
    commitInput(event.currentTarget.value);
  };

  if (!ready) {
    return (
      <main className="white-loading">
        <strong>正在打开本地作品库…</strong>
      </main>
    );
  }

  const workTitle = activeProject?.title ?? "未命名作品";
  const chapterLabel = activeIndex >= 0 ? `第 ${activeIndex + 1} 章` : "第 1 章";
  const previousChapter = activeIndex > 0 ? activeProject?.chapters[activeIndex - 1] : undefined;
  const previousChapterLabel = previousChapter ? `第 ${activeIndex} 章` : "";

  const renderPanelContent = () => {
    if (!activeProject) return null;
    if (dialogMode === "chapters") {
      return (
        <>
          <div className="dlg-head">
            <h2 id="dialog-title">章节目录</h2>
            <button className="round close-btn" onClick={() => closePanel()} aria-label="关闭对话框">
              <WhiteIcon name="close" size={15} />
            </button>
          </div>
          <div className="dialog-body">
            {activeProject.chapters.map((chapter, index) => {
              const chapterDraft = drafts[chapter.id] ?? "";
              const active = chapter.id === activeChapterId;
              return (
                <button
                  className="result"
                  key={chapter.id}
                  onClick={() => {
                    closePanel(false);
                    navigate(chapter.id);
                  }}
                >
                  <b>{pad(index)}</b>
                  <span>
                    {chapter.title}
                    <small>{fmt(count(chapterDraft))} 字</small>
                  </span>
                  <WhiteIcon name={active ? "check" : "right"} size={16} />
                </button>
              );
            })}
            <button
              className="add-chapter-row"
              type="button"
              data-ux="add-chapter"
              onClick={() => {
                closePanel(false);
                createNewChapter();
              }}
            >
              <WhiteIcon name="add" size={16} />
              <span>新建下一章</span>
            </button>
            <p className="empty">按住圆点滑动预览 · ⌘⌥↓ 聚焦章节导航</p>
          </div>
        </>
      );
    }
    if (dialogMode === "works") {
      return (
        <WorksPanel
          projects={projects}
          activeProjectId={activeProjectId}
          activeChapterId={activeChapterId}
          focusImportSignal={worksFocusSignal}
          focusNewWorkSignal={worksFocusNewSignal}
          onClose={() => closePanel(true)}
          onSelectWork={(projectId) => {
            closePanel(false);
            switchProject(projectId);
          }}
          onExportWork={(projectId) => {
            closePanel(false);
            openWorkbench("export", workButtonRef.current, { projectId });
          }}
          onCreateWork={(title) => {
            const existing = projectsRef.current;
            if (existing.some((project) => project.title === title.trim())) {
              return { ok: false, error: "已有同名作品，请换一个名字。" };
            }
            const project = createBlankProject(title, existing);
            const next = [...existing, project];
            saveProjects(next);
            projectsRef.current = next;
            setProjects(next);
            return { ok: true, project };
          }}
          onImportParsed={async (parsed: ParsedImport, filename: string) => {
            const project = await createImportedProject(parsed, filename, projectsRef.current);
            const next = [...projectsRef.current, project];
            saveProjects(next);
            projectsRef.current = next;
            setProjects(next);
            return project;
          }}
          onOpenImported={(projectId) => {
            closePanel(false);
            switchProject(projectId);
          }}
        />
      );
    }
    if (dialogMode === "notes") {
      return (
        <>
          <div className="dlg-head">
            <h2 id="dialog-title">本章批注</h2>
            <button className="round close-btn" onClick={() => closePanel()} aria-label="关闭对话框">
              <WhiteIcon name="close" size={15} />
            </button>
          </div>
          <div className="dialog-body">
            {currentChapterNotes.length ? (
              currentChapterNotes.map((note) => (
                <section className="note-entry" key={note.id}>
                  <blockquote>
                    {note.quote}
                    {note.orphan ? " · 原文已修改" : ""}
                  </blockquote>
                  <p>{note.text}</p>
                  {!note.orphan && (
                    <button className="result note-locate" onClick={() => locateNote(note)}>
                      定位原文 ↗
                    </button>
                  )}
                  <button className="delete" onClick={() => deleteNote(note.id)}>
                    删除批注
                  </button>
                </section>
              ))
            ) : (
              <p className="empty">选中一段正文即可添加批注。</p>
            )}
          </div>
        </>
      );
    }
    if (dialogMode === "newnote") {
      return (
        <>
          <div className="dlg-head">
            <h2 id="dialog-title">添加批注</h2>
            <button className="round close-btn" onClick={() => closePanel()} aria-label="关闭对话框">
              <WhiteIcon name="close" size={15} />
            </button>
          </div>
          <div className="dialog-body">
            <blockquote>{pendingNote?.quote}</blockquote>
            <form id="note-form" onSubmit={submitNote}>
              <textarea
                ref={noteInputRef}
                id="new-note"
                aria-label="批注内容"
                required
                placeholder="写下批注"
                value={noteText}
                onChange={(event) => setNoteText(event.target.value)}
              />
              <button className="primary" type="submit">
                保存批注
              </button>
            </form>
          </div>
        </>
      );
    }
    return null;
  };

  return (
    <div
      className={`white-app ${focusMode ? "focus" : ""} ${keepOverlays ? "keep-overlays" : ""} ${deckCollapsed ? "deck-auto-hidden" : ""} ${bodyCaretReady ? "caret-ready" : ""} ${titleCaretReady ? "title-caret-ready" : ""}`}
      style={typographyCssVars(typography) as CSSProperties}
    >
      <header className="top">
        <div className="top-lead" id="top-lead">
          <button
            className="work"
            data-panel-trigger
            ref={workButtonRef}
            aria-label="切换作品"
            aria-expanded={dialogMode === "works"}
            onClick={() => openWorksPanel(false, workButtonRef.current)}
          >
            <span className={`cover ${activeProjectId === "rooftop-library" || projects.findIndex((item) => item.id === activeProjectId) % 2 === 1 ? "alt" : ""}`}>
              <WhiteIcon name={projects.findIndex((item) => item.id === activeProjectId) % 2 === 1 ? "roof" : "cover"} />
            </span>
            <span className="work-text">
              <small>墨舟 · 写作</small>
              <strong id="work-name">{workTitle}</strong>
            </span>
            <span id="work-arrow">
              <WhiteIcon name="down" style={{ width: 13, height: 13, color: "var(--muted)" }} />
            </span>
          </button>
        </div>
        <div className="tools glass" id="tools" ref={toolsRef} role="group" aria-label="写作工具">
          <button
            className="new-work-seg"
            id="new-work-seg"
            ref={newWorkButtonRef}
            type="button"
            aria-label="新建作品"
            aria-haspopup="dialog"
            aria-expanded={newWorkOpen}
            aria-controls="new-work-popover"
            aria-keyshortcuts="Meta+Alt+N"
            title="新建作品 · ⌘⌥N"
            onClick={(event) => {
              event.stopPropagation();
              toggleNewWorkPopover();
            }}
          >
            <WhiteIcon name="add" size={14} />
            <span className="new-work-label">新建作品</span>
          </button>
          <span className="tools-sep" id="tools-sep" aria-hidden="true" />
          <button
            className="tool"
            data-panel-trigger
            data-action="search"
            ref={searchButtonRef}
            data-tip="搜索全文 · ⌘F"
            aria-label="搜索全文"
            aria-keyshortcuts="Meta+F"
            aria-expanded={dialogMode === "search"}
            onClick={() => openPanel("search", searchButtonRef.current)}
          >
            <WhiteIcon name="search" />
          </button>
          <button
            className="tool"
            data-panel-trigger
            data-action="notes"
            ref={notesButtonRef}
            data-tip="本章批注"
            aria-label={`本章批注${currentChapterNotes.length ? `，${currentChapterNotes.length} 条` : ""}`}
            aria-expanded={dialogMode === "notes"}
            onClick={() => openPanel("notes", notesButtonRef.current)}
          >
            <WhiteIcon name="note" />
            {currentChapterNotes.length > 0 && (
              <span className="badge" id="note-count">
                {currentChapterNotes.length}
              </span>
            )}
          </button>
          <button
            className="tool"
            data-action="focus"
            ref={focusButtonRef}
            data-tip={`${focusMode ? "退出专注" : "专注"} · ⌘⇧E`}
            aria-label={focusMode ? "退出专注" : "专注"}
            aria-pressed={focusMode}
            aria-keyshortcuts="Meta+Shift+E"
            onClick={toggleFocus}
          >
            <WhiteIcon name={focusMode ? "unfocus" : "focus"} />
          </button>
        </div>
      </header>

      <main
        className="viewport"
        id="viewport"
        ref={viewportRef}
        onScroll={(event) => {
          if (suppressRef.current) return;
          const top = event.currentTarget.scrollTop;
          if (!compactRef.current && top > 96) {
            compactRef.current = true;
            setTitleCompact(true);
          } else if (compactRef.current && top < 36) {
            compactRef.current = false;
            setTitleCompact(false);
          }
          updateSelection();
          updateDeckAutoHide();
          if (dialogModeRef.current === "newnote") positionPanel();
          window.clearTimeout(scrollTimerRef.current);
          scrollTimerRef.current = window.setTimeout(() => {
            capture();
            persistPositionNow();
          }, 100);
        }}
      >
        <article className="manuscript">
          <div className="sheet" id="sheet" ref={sheetRef}>
          <div className="meta-row">
            <div className="meta">
              <span>
                <WhiteIcon name="paragraph" style={{ width: 16, height: 16 }} />
              </span>
              <span>{chapterLabel}</span>
            </div>
            {activeIndex > 0 && (
              <button
                className="recap-entry"
                id="recap-entry"
                type="button"
                data-action="recap"
                aria-keyshortcuts="Meta+Shift+I"
                title="前情回顾 · ⌘⇧I"
                aria-expanded={showHandoff}
                onClick={toggleHandoffManual}
              >
                <WhiteIcon name="bookmark" size={13} />
                <span>前情</span>
              </button>
            )}
          </div>
          {titleEditing ? (
            <input
              id="chapter-name"
              ref={titleInputRef}
              className={`chapter-title-input ${titleCompact ? "is-compact" : ""}`}
              value={titleDraft}
              placeholder="新章节"
              aria-label="编辑章节标题"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                titleDraftRef.current = event.target.value;
                setTitleDraft(event.target.value);
              }}
              onCompositionStart={() => {
                titleComposingRef.current = true;
                setTitleComposing(true);
              }}
              onCompositionEnd={(event) => {
                titleComposingRef.current = false;
                setTitleComposing(false);
                titleDraftRef.current = event.currentTarget.value;
                setTitleDraft(event.currentTarget.value);
              }}
              onFocus={() => setTitleFocused(true)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || titleComposingRef.current || event.keyCode === 229) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitTitleEdit(true);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  cancelTitleEdit(true);
                }
              }}
              onBlur={() => {
                setTitleFocused(false);
                commitTitleEdit(false);
              }}
            />
          ) : (
            <h1
              id="chapter-name"
              className={`editable-title ${titleCompact ? "is-compact" : ""}`}
              tabIndex={0}
              role="button"
              title="点击编辑章节标题"
              aria-label={`章节标题：${currentChapter?.title ?? "未命名章节"}，点击编辑`}
              onClick={startTitleEdit}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter" || event.key === "F2") {
                  event.preventDefault();
                  startTitleEdit();
                }
              }}
            >
              {currentChapter?.title ?? "未命名章节"}
            </h1>
          )}
          <div className="byline">
            <span id="chapter-count">{fmt(wordCount)} 字</span>
            <span className="dot-divider" />
            <button
              className="saved"
              type="button"
              title="立即保存 · ⌘S"
              onClick={() => void saveNow({ showPanel: true })}
            >
              <WhiteIcon name="cloud" style={{ width: 14, height: 14, color: "var(--tool-text)" }} />
              <span role="status">{saveStatusText}</span>
            </button>
            <button
              className="history-link"
              ref={historyButtonRef}
              aria-keyshortcuts="Meta+Shift+H"
              aria-haspopup="dialog"
              title="版本历史 · ⌘⇧H"
              onClick={() => openWorkbench("versions", historyButtonRef.current, { chapterId: activeChapterId })}
            >
              <WhiteIcon name="history" style={{ width: 13, height: 13 }} />
              版本历史
            </button>
          </div>
          <textarea
            id="writer"
            ref={editorRef}
            className="writer"
            aria-label="章节正文"
            rows={1}
            spellCheck={false}
            defaultValue=""
            onInput={(event) => {
              const value = event.currentTarget.value;
              resizeEditor();
              if (!composingRef.current && !(event.nativeEvent as InputEvent).isComposing) {
                commitInput(value);
              }
            }}
            onCompositionStart={() => {
              setComposing(true);
              editorCompositionStart();
            }}
            onCompositionEnd={(event) => {
              setComposing(false);
              editorCompositionEnd(event);
            }}
            onSelect={() => {
              if (suppressRef.current) return;
              capture();
              updateProgress();
              updateSelection();
              updateDeckAutoHide();
            }}
            onBlur={(event) => {
              setEditorFocused(false);
              if (event.relatedTarget !== selectionBarRef.current) setSelectionPos(null);
              capture();
              persistDraftNow();
              persistPositionNow();
              setDeckAutoHidden(false);
            }}
            onFocus={() => {
              setEditorFocused(true);
              updateDeckAutoHide();
            }}
            onClick={() => {
              updateDeckAutoHide();
              updateSelection();
            }}
            onKeyUp={() => {
              updateDeckAutoHide();
              updateProgress();
              updateSelection();
            }}
          />
          </div>
        </article>
      </main>

      <CaretOverlay
        editorRef={editorRef}
        variant="body"
        active={editorFocused && !titleEditing}
        windowFocused={windowFocused}
        composing={composing}
        revision={`${activeProjectId}-${activeChapterId}-${typography.charsPerLine}-${typography.fontSize}-${typography.lineHeight}-${typography.fontFamily}-${draft.length}`}
        onAvailabilityChange={reportBodyCaretAvailable}
      />
      <CaretOverlay
        editorRef={titleInputRef}
        variant="title"
        active={titleEditing && titleFocused}
        windowFocused={windowFocused}
        composing={titleComposing}
        revision={`${activeChapterId}-${titleEditing}-${titleDraft.length}`}
        onAvailabilityChange={reportTitleCaretAvailable}
      />

      <button
        className="type-anchor"
        id="type-anchor"
        ref={typeAnchorRef}
        type="button"
        aria-label="排版设置"
        aria-haspopup="dialog"
        aria-expanded={typeOpen}
        aria-controls="type-popover"
        title="排版 · ⌘⇧P"
        style={anchorLeft !== null ? { left: `${anchorLeft}px` } : undefined}
        onClick={(event) => {
          event.stopPropagation();
          toggleTypePopover();
        }}
      >
        Aa
      </button>

      <TypographyPopover
        open={typeOpen}
        anchorRef={typeAnchorRef}
        value={typography}
        onChange={updateTypography}
        onClose={({ restoreFocus } = {}) => closeTypePopover(Boolean(restoreFocus))}
      />

      <NewWorkPopover
        open={newWorkOpen}
        anchorRef={toolsRef}
        buttonRef={newWorkButtonRef}
        existingTitles={projects.map((project) => project.title)}
        onCreate={(title) => {
          const existing = projectsRef.current;
          if (existing.some((project) => project.title === title)) {
            return { ok: false, error: "已有同名作品，请换一个名字。" };
          }
          const project = createBlankProject(title, existing);
          const next = [...existing, project];
          saveProjects(next);
          projectsRef.current = next;
          setProjects(next);
          if (dialogModeRef.current) closePanel(false);
          if (workbenchModalRef.current) closeWorkbench(false);
          closeMoreMenu(false);
          closeTypePopover(false);
          switchProject(project.id, { focusStart: true });
          showWorkToast(`已新建作品《${project.title}》`);
          return { ok: true, project };
        }}
        onImport={() => {
          closeNewWorkPopover(false);
          openWorksPanel(true, workButtonRef.current);
        }}
        onClose={({ restoreFocus } = {}) => closeNewWorkPopover(Boolean(restoreFocus))}
      />

      <footer
        className="deck glass"
        id="deck"
        aria-label="章节导航"
        ref={deckRef}
        data-collapsed={deckCollapsed ? "true" : "false"}
        onFocusCapture={() => setDeckFocused(true)}
        onBlurCapture={(event) => {
          if (!deckRef.current?.contains(event.relatedTarget as Node | null)) setDeckFocused(false);
        }}
      >
        {backStack.length > 0 && (
          <button
            className="return glass"
            data-action="back"
            onClick={goBack}
          >
            <WhiteIcon name="back" style={{ width: 15, height: 15 }} />
            返回写作位置
          </button>
        )}
        <button
          className="round"
          data-panel-trigger
          data-action="chapters"
          ref={chaptersButtonRef}
          data-tip="章节目录 · ⌘⌥↓ 聚焦导航"
          aria-label="章节目录"
          aria-expanded={dialogMode === "chapters"}
          onClick={() => openPanel("chapters", chaptersButtonRef.current)}
        >
          <WhiteIcon name="list" style={{ width: 18, height: 18 }} />
        </button>
        <div
          className="track"
          id="track"
          ref={trackRef}
          role="group"
          aria-label="章节导航。点选跳章，按住滑动临时预览。方向键预览，回车跳章。"
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={(event) => finishGesture(event, true)}
          onPointerCancel={(event) => finishGesture(event, false)}
          onLostPointerCapture={(event) => finishGesture(event, false)}
          onKeyDown={handleTrackKeyDown}
          onPointerLeave={() => {
            ignoreHoverRef.current = false;
            if (!gestureRef.current && !spacePreviewRef.current) setPeek(null);
          }}
          onBlur={(event) => {
            if (!trackRef.current?.contains(event.relatedTarget as Node | null)) {
              if (!spacePreviewRef.current) setPeek(null);
            }
          }}
        >
          {currentChaptersForTrack.map((chapter, index) => {
            const isCurrent = chapter.id === activeChapterId;
            const chapterDraft = drafts[chapter.id] ?? "";
            return (
              <button
                key={chapter.id}
                className="segment"
                data-chapter={chapter.id}
                aria-current={isCurrent}
                aria-label={`第 ${index + 1} 章 ${chapter.title}，${fmt(count(chapterDraft))} 字`}
                onPointerEnter={(event) => {
                  if (
                    event.pointerType === "mouse" &&
                    !gestureRef.current &&
                    !spacePreviewRef.current &&
                    !ignoreHoverRef.current
                  ) {
                    segmentPreview(index, false, "hover", event.currentTarget);
                  }
                }}
                onClick={(event) => {
                  if (event.detail === 0 && !composingRef.current) {
                    endPeek();
                    navigate(chapter.id);
                  }
                }}
              >
                {isCurrent ? (
                  <>
                    <span className="seg-num">{pad(index)}</span>
                    <span className="seg-label">{chapter.title}</span>
                  </>
                ) : (
                  <span className="dot" />
                )}
              </button>
            );
          })}
          <span className="add-chapter-sep" aria-hidden="true" />
          <button
            className="add-chapter-pill"
            id="add-chapter-pill"
            type="button"
            aria-label="新建下一章"
            title={`新建下一章（接在第 ${currentChaptersForTrack.length} 章之后）· ⌘⇧N`}
            onClick={() => {
              endPeek();
              createNewChapter();
            }}
          >
            <WhiteIcon name="add" size={13} />
            <span className="add-chapter-label">新章</span>
          </button>
          {peek && (
            <div
              className="probe"
              id="probe"
              aria-hidden="true"
              style={{ left: `${peek.pct}%` }}
            />
          )}
        </div>
        <span
          className="dock-progress"
          id="location"
          aria-label={`${fmt(progress.offset)} / ${fmt(progress.total)} 字`}
        >
          {progress.percent}%
        </span>
      </footer>

      {peek && peekChapter && (
        <div
          className="peek glass"
          id="peek"
          role="region"
          aria-label="临时章末预览"
          style={{
            left: `${Math.max(
              15,
              Math.min(
                window.innerWidth - Math.min(454, window.innerWidth - 30) - 15,
                (trackRef.current?.getBoundingClientRect().left ?? 0) +
                  ((trackRef.current?.getBoundingClientRect().width ?? 0) * peek.pct) / 100 -
                  Math.min(454, window.innerWidth - 30) / 2,
              ),
            )}px`,
          }}
        >
          <div className="peek-header">
            <span>第 {peek.index + 1} 章 · 章末预览</span>
            <span>{peek.keyboard ? "回车跳章 · Esc 关闭" : peek.mode === "hover" ? "点击跳章" : "松手回到正文"}</span>
          </div>
          <h2>{peekChapter.title}</h2>
          <p>{peekText || "本章暂无正文"}</p>
        </div>
      )}

      {selectionPos && (
        <button
          id="selection"
          ref={selectionBarRef}
          className="selection"
          aria-keyshortcuts="Meta+Alt+A"
          style={{ left: selectionPos.left, top: selectionPos.top }}
          onPointerDown={(event) => event.preventDefault()}
          onClick={newNote}
        >
          <WhiteIcon name="add" style={{ width: 15, height: 15 }} />
          添加批注
        </button>
      )}

      {showHandoff && (
        <HandoffPanel
          previousEnding={handoff?.previousEnding}
          previousChapterLabel={previousChapterLabel}
          entries={handoffEntries}
          onJumpEnding={(evidence) => jumpToEvidence(evidence, { pushStack: true })}
          onJumpEntry={(evidence) => jumpToEvidence(evidence, { pushStack: true })}
          onDismiss={() => {
            setHandoffDismissed(true);
            setHandoffManualOpen(false);
          }}
          onContinue={() => void continueWithHandoff()}
          busy={aiBusy}
          hasModel={modelConfigured}
        />
      )}

      <ChangePanel
        open={changePanelOpen && (!focusMode || keepOverlays)}
        report={activeReport}
        chapterLabel={chapterLabel}
        confirmedCount={confirmedCount}
        onClose={() => setChangePanelOpen(false)}
        onReturnToText={(evidence) => jumpToEvidence(evidence)}
        onResolve={(reportId, changeId, action) => void resolveChange(reportId, changeId, action)}
      />

      {dialogMode === "search" && (
        <div
          className="modal-layer"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) event.preventDefault();
          }}
        >
          <section
            className="dialog search-dialog glass"
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-title"
            ref={panelRef as RefObject<HTMLElement | null>}
          >
            <div className="dlg-head">
              <h2 id="dialog-title">搜索作品</h2>
              <button className="round close-btn" onClick={() => closePanel()} aria-label="关闭对话框">
                <WhiteIcon name="close" size={15} />
              </button>
            </div>
            <label className="search-input">
              <WhiteIcon name="search" style={{ width: 17, height: 17 }} />
              <input
                id="query"
                ref={searchInputRef}
                type="text"
                placeholder="输入章名或正文词句"
                aria-label="搜索章名或正文"
                autoComplete="off"
                value={searchInput}
                onChange={(event) => {
                  const value = event.target.value;
                  setSearchInput(value);
                  if (!composingRef.current && !(event.nativeEvent as InputEvent).isComposing) {
                    setCommittedQuery(value);
                  }
                }}
                onCompositionStart={beginSearchComposition}
                onCompositionEnd={endSearchComposition}
                onKeyDown={(event) => {
                  if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    panelRef.current?.querySelector<HTMLButtonElement>(".result")?.focus({ preventScroll: true });
                  } else if (event.key === "Enter") {
                    event.preventDefault();
                    const first = panelRef.current?.querySelector<HTMLButtonElement>(".result");
                    if (first) first.click();
                  }
                }}
              />
            </label>
            <div id="results" className="results">
              {!committedQuery.trim() ? (
                <p className="empty">输入章名或正文中的词句。</p>
              ) : searchMatches.length ? (
                searchMatches.map((match, index) => (
                  <button
                    className="result"
                    key={`${match.chapterId}-${match.matchTitle}-${index}`}
                    data-result={index}
                    onClick={() => jumpSearch(match)}
                    onKeyDown={(event) => {
                      if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
                      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                        event.preventDefault();
                        const rows = Array.from(panelRef.current?.querySelectorAll<HTMLButtonElement>(".result") ?? []);
                        const currentIndex = rows.indexOf(event.currentTarget);
                        const nextIndex =
                          (currentIndex + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
                        rows[nextIndex]?.focus({ preventScroll: true });
                      } else if (event.key === "Enter") {
                        event.preventDefault();
                        jumpSearch(match);
                      }
                    }}
                  >
                    <b>{pad(match.chapterIndex)}</b>
                    <span>
                      {match.title}
                      {!match.matchTitle && (
                        <small>
                          {match.before}
                          <mark>{match.match}</mark>
                          {match.after}
                        </small>
                      )}
                    </span>
                    <WhiteIcon name="right" style={{ width: 16, height: 16, color: "var(--emphasis)", marginLeft: "auto" }} />
                  </button>
                ))
              ) : (
                <p className="empty">没有找到匹配内容。</p>
              )}
            </div>
            <div className="command-help">
              <span>
                <kbd>↓</kbd> 选结果
              </span>
              <span>
                <kbd>↵</kbd> 跳转
              </span>
            </div>
          </section>
        </div>
      )}

      {dialogMode && dialogMode !== "search" && (
        <section
          className={`dialog panel-dialog mode-${dialogMode} glass`}
          role="dialog"
          aria-modal="false"
          aria-labelledby="dialog-title"
          ref={panelRef as RefObject<HTMLElement | null>}
          style={{ left: panelStyle.left, top: panelStyle.top, width: dialogMode === "chapters" ? 340 : dialogMode === "works" ? 360 : 358, maxHeight: panelStyle.maxHeight }}
        >
          {renderPanelContent()}
        </section>
      )}

      {notice && (
        <div className="w-toast" role="status">
          {notice}
        </div>
      )}

      <MoreMenu
        open={moreOpen}
        quiet={deckCollapsed}
        buttonRef={moreButtonRef}
        onToggle={toggleMoreMenu}
        onSelect={handleMoreAction}
        onFocusHoldChange={setMoreFocusHold}
      />

      {workbenchModal === "export" && activeProject && (() => {
        const targetProject = projects.find((item) => item.id === exportTargetProjectId) || activeProject;
        const targetIsActive = targetProject.id === activeProjectId;
        const storedDrafts = targetIsActive ? null : readWhiteDrafts(targetProject.id);
        const targetSaved = targetIsActive ? [] : readSavedChapters(targetProject.id);
        const targetDrafts: Record<number, string> = {};
        for (const chapter of targetProject.chapters) {
          targetDrafts[chapter.id] = targetIsActive
            ? drafts[chapter.id] ?? ""
            : storedDrafts?.[String(chapter.id)] ??
              targetSaved.find((item) => item.id === chapter.id)?.content ??
              "";
        }
        const targetNotes = targetIsActive ? notes : readWhiteNotes(targetProject.id);
        const pos = readWritingPosition(targetProject.id);
        const initialChapter =
          targetIsActive
            ? activeChapterId
            : pos && targetProject.chapters.some((chapter) => chapter.id === pos.chapterId)
              ? pos.chapterId
              : targetProject.chapters[0]?.id ?? 0;
        return (
          <ExportModal
            project={targetProject}
            drafts={targetDrafts}
            notes={targetNotes}
            initialChapterId={initialChapter}
            onClose={() => closeWorkbench(true)}
          />
        );
      })()}

      {workbenchModal === "versions" && activeProject && (
        <VersionsModal
          project={activeProject}
          initialChapterId={versionsInitialChapter || activeChapterId}
          drafts={drafts}
          onReplaceDraft={replaceDraftContent}
          onUndoPendingChange={(undo) => {
            setVersionUndo(undo);
            versionUndoRef.current = undo;
          }}
          onClose={() => closeWorkbench(true)}
        />
      )}

      {workbenchModal === "sessions" && activeProject && activeSession && (
        <SessionsModal
          project={activeProject}
          activeChapterId={activeChapterId}
          drafts={drafts}
          session={activeSession}
          onSessionChanged={(session) => {
            setActiveSession(session);
            activeSessionRef.current = session;
          }}
          onClose={() => closeWorkbench(true)}
        />
      )}

      {workbenchModal === "characters" && activeProject && (
        <CharactersDrawer
          project={activeProject}
          characters={characters}
          storylines={storylines}
          conflicts={characterConflicts}
          onSave={updateCharactersState}
          onClearConflicts={() => {
            setCharacterConflicts([]);
            clearCharacterConflicts(activeProject.id);
          }}
          onJumpChapter={jumpToChapterIndex}
          onClose={() => closeWorkbench(true)}
        />
      )}

      {workbenchModal === "storylines" && activeProject && (
        <StorylinesDrawer
          project={activeProject}
          storylines={storylines}
          characters={characters}
          conflicts={storylineConflicts}
          currentChapterIndex={Math.max(0, activeIndex)}
          onSave={updateStorylinesState}
          onClearConflicts={() => {
            setStorylineConflicts([]);
            clearStorylineConflicts(activeProject.id);
          }}
          onJumpChapter={jumpToChapterIndex}
          onClose={() => closeWorkbench(true)}
        />
      )}

      {workbenchModal === "settings" && activeProject && (
        <SettingsModal
          project={activeProject}
          settings={workSettings}
          onSettingsChange={updateWorkSettings}
          onModelChanged={refreshModelConfigured}
          onClose={() => closeWorkbench(true)}
        />
      )}

      {chapterUndoToast && !focusMode && (
        <div className="wb-toast toast" role="status" aria-live="polite">
          <span>已新建章节</span>
          <button
            className="toast-action"
            type="button"
            onClick={() => undoNewChapter(chapterUndoToast)}
          >
            撤销
          </button>
        </div>
      )}
      {!chapterUndoToast && undoToast && !focusMode && (
        <div className="wb-toast toast" role="status" aria-live="polite">
          <span>已恢复版本，当前正文已替换。</span>
          <button
            className="toast-action"
            type="button"
            onClick={() => applyVersionUndo(undoToast)}
          >
            撤销
          </button>
        </div>
      )}
      {!chapterUndoToast && !undoToast && workToast && !focusMode && (
        <div className="wb-toast toast" role="status" aria-live="polite">
          <span>{workToast}</span>
        </div>
      )}
    </div>
  );
}

export default App;
