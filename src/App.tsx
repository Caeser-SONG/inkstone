import { SelectField } from "./components/SelectField";
import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookBookmark,
  BookOpen,
  CaretDown,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  Compass,
  Copy,
  Export,
  FileArrowUp,
  FolderOpen,
  GearSix,
  NotePencil,
  Plus,
  Sparkle,
  Trash,
  UsersThree,
  UsersFour,
  X,
} from "@phosphor-icons/react";
import { ContextMenu, type MenuAnchor } from "./components/ContextMenu";
import { DeleteChapterDialog } from "./components/DeleteChapterDialog";
import { CreativeWorkshop } from "./components/CreativeWorkshop";
import { CreativeCharterModal } from "./components/CreativeCharterModal";
import { ModelSettings } from "./components/ModelSettings";
import { SkillManager } from "./components/SkillManager";
import { ToolButton } from "./components/ToolButton";
import { WorkspaceView } from "./components/WorkspaceView";
import { WritingSessionSummary } from "./components/WritingSessionSummary";
import { EvidenceDialog } from "./components/HandoffEvidence";
import type { HistoryComparison } from "./components/HandoffSections";
import { handoffCopy as copy } from "./copy/serialHandoff";
import type { VersionEvidence, WritingPosition } from "./types/serialHandoff";
import { WritingView } from "./components/WritingView";
import { initialDraft } from "./data/demo";
import { generateNovelContinuation } from "./services/model";
import { resolveModelSettings, type EnvironmentKeys } from "./services/modelProviders";
import { readModelEnvironment } from "./services/modelTransport";
import { importTextFile } from "./services/importText";
import { analyzeSavedChapters, fallbackAnalysis } from "./services/storyAgent";
import { analyzeSaveReport, recordChapterSave, restoreWritingPosition, saveWritingPosition } from "./services/serialHandoff";
import {
  initializePersistentStorage,
  readActiveProjectId,
  readActiveWritingSession,
  readChapterGuide,
  readChapterHistory,
  readCreativeCharter,
  readEditorPreferences,
  readLibrary,
  readModelConfig,
  readProjects,
  readSavedChapters,
  readSkills,
  readStoryAnalysis,
  readWritingSessions,
  readWritingPosition,
  saveActiveProjectId,
  saveActiveWritingSession,
  saveChapterGuide,
  saveChapterVersion,
  saveCreativeCharter,
  saveEditorPreferences,
  saveModelConfig,
  saveProjects,
  saveSavedChapter,
  saveSavedChapters,
  saveSkills,
  saveStoryAnalysis,
  saveWritingSessions,
} from "./services/storage";
import type { StorageLocation } from "./services/nativeStore";
import { availableSkills } from "./services/skills";
import type {
  ActiveWritingSession,
  Chapter,
  ChapterGuide,
  ChapterVersion,
  CreativeCharter,
  EditorPreferences,
  NovelProject,
  SavedChapter,
  StoryAnalysis,
  StoryDecision,
  StoryEvidence,
  StoryMemoryStatus,
  View,
  WorkshopRound,
  WritingSession,
  WritingSkill,
} from "./types/story";
import "./App.css";

type IconType = typeof BookOpen;
type CreationMode = "project" | "chapter" | null;
type WorkspaceMenu = MenuAnchor & { chapter?: Chapter };

const navItems: { label: string; icon: IconType; view: View }[] = [
  { label: "写作", icon: NotePencil, view: "write" },
  { label: "故事线", icon: Compass, view: "outline" },
  { label: "人物", icon: UsersThree, view: "characters" },
  { label: "工作组", icon: UsersFour, view: "workshop" },
  { label: "资料库", icon: FolderOpen, view: "library" },
];

function getActiveWritingSeconds(
  session: ActiveWritingSession,
  now = Date.now(),
) {
  if (session.status !== "running" || !session.resumedAt)
    return session.accruedSeconds;
  return (
    session.accruedSeconds +
    Math.max(0, Math.floor((now - Date.parse(session.resumedAt)) / 1000))
  );
}

function emptyChapterGuide(chapterId: number): ChapterGuide {
  return {
    chapterId,
    goal: "",
    conflict: "",
    hook: "",
    updatedAt: new Date().toISOString(),
  };
}

function writingScene(project?: NovelProject) {
  if (!project) return { chapterId: 0, draft: "", position: null };
  const saved = readSavedChapters(project.id);
  const chapterText = (id: number) => saved.find((chapter) => chapter.id === id)?.content ??
    (project.id === "demo-project" && id === 1 ? initialDraft : "");
  const position = restoreWritingPosition(project.id, project.chapters, chapterText);
  const chapterId = position?.chapterId ?? (readWritingPosition(project.id) ? 0 : project.chapters[0]?.id ?? 0);
  return { chapterId, draft: chapterId ? chapterText(chapterId) : "", position };
}

function App() {
  const initialProjects = readProjects();
  const initialProjectId = readActiveProjectId(initialProjects);
  const [projects, setProjects] = useState<NovelProject[]>(initialProjects);
  const [activeProjectId, setActiveProjectId] = useState(initialProjectId);
  const activeProject =
    projects.find((project) => project.id === activeProjectId) || projects[0];
  const [view, setView] = useState<View>("write");
  const [initialScene] = useState(() => writingScene(activeProject));
  const [activeChapter, setActiveChapter] = useState(initialScene.chapterId);
  const [draft, setDraft] = useState(initialScene.draft);
  const [restorePosition, setRestorePosition] = useState(initialScene.position);
  const [evidencePreview, setEvidencePreview] = useState<VersionEvidence | null>(null);
  const [historyComparison, setHistoryComparison] = useState<HistoryComparison & { key: number }>();
  const comparisonKey = useRef(0);
  const chapterListTitle = useRef<HTMLHeadingElement>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [rightPanel, setRightPanel] = useState<"insight" | "graph">("insight");
  const [aiBusy, setAiBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [charterOpen, setCharterOpen] = useState(false);
  const [historyChapter, setHistoryChapter] = useState<Chapter>();
  const [workspaceMenu, setWorkspaceMenu] = useState<WorkspaceMenu>();
  const [chapterToDelete, setChapterToDelete] = useState<Chapter>();
  const sidebarProjectMenu = useRef<HTMLButtonElement>(null);
  const closeWorkspaceMenu = useCallback(() => setWorkspaceMenu(undefined), []);
  const [writingHistoryOpen, setWritingHistoryOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importFileName, setImportFileName] = useState("");
  const [importError, setImportError] = useState("");
  const [importing, setImporting] = useState(false);
  const [history, setHistory] = useState<ChapterVersion[]>([]);
  const [creationMode, setCreationMode] = useState<CreationMode>(null);
  const [creationTitle, setCreationTitle] = useState("");
  const creationDialog = useRef<HTMLDialogElement>(null);
  const creationInput = useRef<HTMLInputElement>(null);
  const creationTrigger = useRef<HTMLButtonElement>(null);
  const [modelSettings, setModelSettings] = useState(readModelConfig);
  const [modelEnvironment, setModelEnvironment] = useState<EnvironmentKeys>({});
  const modelConfig = useMemo(() => {
    const resolved = resolveModelSettings(modelSettings, modelEnvironment);
    // A detected key can list models before the author has picked one.
    return resolved.model ? resolved : { ...resolved, apiKey: "" };
  }, [modelSettings, modelEnvironment]);
  const [savedChapters, setSavedChapters] = useState<SavedChapter[]>(() =>
    readSavedChapters(initialProjectId),
  );
  const [storyAnalysis, setStoryAnalysis] = useState<StoryAnalysis | null>(() =>
    readStoryAnalysis(initialProjectId),
  );
  const [chapterGuide, setChapterGuide] = useState<ChapterGuide>(
    () =>
      readChapterGuide(initialProjectId, initialScene.chapterId) ||
      emptyChapterGuide(initialScene.chapterId),
  );
  const [creativeCharter, setCreativeCharter] = useState<CreativeCharter>(() =>
    readCreativeCharter(initialProjectId),
  );
  const [skills, setSkills] = useState<WritingSkill[]>(() =>
    readSkills(initialProjectId),
  );
  const [editorPreferences, setEditorPreferences] = useState<EditorPreferences>(
    () => readEditorPreferences(initialProjectId),
  );
  const [activeWritingSession, setActiveWritingSession] =
    useState<ActiveWritingSession | null>(() =>
      readActiveWritingSession(initialProjectId),
    );
  const [writingSessions, setWritingSessions] = useState<WritingSession[]>(() =>
    readWritingSessions(initialProjectId),
  );
  const [sessionClock, setSessionClock] = useState(() => Date.now());
  const [repositoryLocation, setRepositoryLocation] =
    useState<StorageLocation | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const agentBusyRef = useRef(false);
  const visibleProjectId = useRef(activeProject?.id);
  visibleProjectId.current = activeProject?.id;
  const wordCount = useMemo(() => draft.replace(/\s/g, "").length, [draft]);
  const currentChapter = activeProject?.chapters.find(
    (chapter) => chapter.id === activeChapter,
  );

  useEffect(() => {
    let cancelled = false;
    void Promise.all([initializePersistentStorage(), readModelEnvironment()])
      .then(([location, environment]) => {
        if (cancelled) return;
        setModelSettings(readModelConfig());
        setModelEnvironment(environment);
        const nextProjects = readProjects();
        const nextProjectId = readActiveProjectId(nextProjects);
        const nextProject =
          nextProjects.find((project) => project.id === nextProjectId) ||
          nextProjects[0];
        saveProjects(nextProjects);
        setProjects(nextProjects);
        setActiveProjectId(nextProjectId);
        const scene = writingScene(nextProject);
        setActiveChapter(scene.chapterId);
        setDraft(scene.draft);
        setRestorePosition(scene.position);
        setSavedChapters(readSavedChapters(nextProjectId));
        setStoryAnalysis(readStoryAnalysis(nextProjectId));
        setChapterGuide(
          readChapterGuide(nextProjectId, scene.chapterId) ||
            emptyChapterGuide(scene.chapterId),
        );
        setCreativeCharter(readCreativeCharter(nextProjectId));
        setSkills(readSkills(nextProjectId));
        setEditorPreferences(readEditorPreferences(nextProjectId));
        setActiveWritingSession(readActiveWritingSession(nextProjectId));
        setWritingSessions(readWritingSessions(nextProjectId));
        setSessionClock(Date.now());
        setRepositoryLocation(location);
      })
      .catch((error) => {
        if (cancelled) return;
        setNotice(
          `本地作品库未启动，将使用兼容模式：${error instanceof Error ? error.message : "未知错误"}`,
        );
        setRepositoryLocation({ mode: "browser" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const runStoryAgent = async (
    chapterList: SavedChapter[],
    trigger: "save" | "timer" | "manual",
  ) => {
    if (!chapterList.length) {
      if (trigger === "manual")
        setNotice("请先保存至少一章正文，再整理故事线。");
      return;
    }
    if (agentBusyRef.current || !activeProject) return;
    agentBusyRef.current = true;
    setAgentBusy(true);
    try {
      const startingAnalysis = readStoryAnalysis(activeProject.id);
      const analysis = await analyzeSavedChapters(
        modelConfig,
        chapterList,
        startingAnalysis || undefined,
        creativeCharter,
      );
      const latest = readSavedChapters(activeProject.id);
      if (latest.length !== chapterList.length || chapterList.some((chapter, index) =>
        latest[index].id !== chapter.id || latest[index].savedAt !== chapter.savedAt)) return;
      const authorState = readStoryAnalysis(activeProject.id);
      const authorMemories = authorState?.memories?.filter((memory) => memory.status !== "pending" || memory.origin === "author") ?? [];
      const authorIds = new Set(authorMemories.map((memory) => memory.id));
      analysis.memories = [...authorMemories, ...(analysis.memories ?? []).filter((memory) => !authorIds.has(memory.id))];
      analysis.decisions = authorState?.decisions ?? [];
      analysis.dismissedCheckIds = authorState?.dismissedCheckIds ?? [];
      saveStoryAnalysis(activeProject.id, analysis);
      if (visibleProjectId.current !== activeProject.id) return;
      setStoryAnalysis(analysis);
      if (trigger === "save" && !modelConfig.apiKey)
        setNotice("已保存。未配置模型，已更新本地文本索引。");
      if (trigger === "manual" && !modelConfig.apiKey)
        setNotice("尚未配置模型，已更新本地文本索引。");
      if (trigger !== "timer" && modelConfig.apiKey)
        setNotice("故事 Agent 已根据已保存内容更新摘要、人物和故事线。");
    } catch (error) {
      if (trigger !== "timer" && visibleProjectId.current === activeProject.id)
        setNotice(
          `故事 Agent 更新失败：${error instanceof Error ? error.message : "未知错误"}`,
        );
    } finally {
      agentBusyRef.current = false;
      setAgentBusy(false);
    }
  };

  useEffect(() => {
    if (!savedChapters.length || modelConfig.agentInterval <= 0) return;
    const timer = window.setInterval(() => {
      void runStoryAgent(savedChapters, "timer");
    }, modelConfig.agentInterval * 60_000);
    return () => window.clearInterval(timer);
  }, [savedChapters, modelConfig, creativeCharter]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (activeWritingSession?.status !== "running") return;
    const timer = window.setInterval(() => setSessionClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeWritingSession?.status]);

  useEffect(() => {
    const pauseWritingSession = () => {
      if (activeWritingSession?.status !== "running" || !activeProject) return;
      const paused = {
        ...activeWritingSession,
        accruedSeconds: getActiveWritingSeconds(activeWritingSession),
        resumedAt: undefined,
        status: "paused" as const,
      };
      saveActiveWritingSession(activeProject.id, paused);
      setActiveWritingSession(paused);
    };
    const pauseWhenHidden = () => {
      if (document.visibilityState === "hidden") pauseWritingSession();
    };
    document.addEventListener("visibilitychange", pauseWhenHidden);
    window.addEventListener("pagehide", pauseWritingSession);
    return () => {
      document.removeEventListener("visibilitychange", pauseWhenHidden);
      window.removeEventListener("pagehide", pauseWritingSession);
    };
  }, [activeProject, activeWritingSession]);

  const selectProject = (projectId: string) => {
    const project = projects.find((item) => item.id === projectId);
    if (!project) return;
    if (activeWritingSession?.status === "running" && activeProject) {
      const paused = {
        ...activeWritingSession,
        accruedSeconds: getActiveWritingSeconds(activeWritingSession),
        resumedAt: undefined,
        status: "paused" as const,
      };
      saveActiveWritingSession(activeProject.id, paused);
    }
    saveActiveProjectId(projectId);
    setActiveProjectId(projectId);
    const scene = writingScene(project);
    setActiveChapter(scene.chapterId);
    setDraft(scene.draft);
    setRestorePosition(scene.position);
    setHistoryComparison(undefined);
    setSavedChapters(readSavedChapters(projectId));
    setStoryAnalysis(readStoryAnalysis(projectId));
    setChapterGuide(
      readChapterGuide(projectId, scene.chapterId) ||
        emptyChapterGuide(scene.chapterId),
    );
    setCreativeCharter(readCreativeCharter(projectId));
    setSkills(readSkills(projectId));
    setEditorPreferences(readEditorPreferences(projectId));
    setActiveWritingSession(readActiveWritingSession(projectId));
    setWritingSessions(readWritingSessions(projectId));
    setSessionClock(Date.now());
    setView("write");
  };

  useEffect(() => {
    if (repositoryLocation && view === "write" && !activeChapter) chapterListTitle.current?.focus();
  }, [activeChapter, activeProjectId, repositoryLocation, view]);

  const navigate = (next: View) => {
    if (next === "write" && view !== "write" && activeProject) {
      const position = restoreWritingPosition(activeProject.id, activeProject.chapters, () => draft);
      setRestorePosition(position?.chapterId === activeChapter ? position : null);
    }
    setView(next);
  };

  const persistWritingPosition = (position: WritingPosition) => {
    if (!activeProject || !repositoryLocation) return;
    void saveWritingPosition(activeProject.id, position).catch(() => {
      if (visibleProjectId.current === activeProject.id) setNotice(copy.positionError);
    });
  };

  const updateChapters = (nextChapters: Chapter[]) => {
    if (!activeProject) return;
    const nextProjects = projects.map((project) =>
      project.id === activeProject.id
        ? { ...project, chapters: nextChapters }
        : project,
    );
    setProjects(nextProjects);
    saveProjects(nextProjects);
  };

  const selectChapter = (chapter: Chapter, pauseSession = true) => {
    if (pauseSession && activeWritingSession?.status === "running") {
      const paused = {
        ...activeWritingSession,
        accruedSeconds: getActiveWritingSeconds(activeWritingSession),
        resumedAt: undefined,
        status: "paused" as const,
      };
      if (activeProject) saveActiveWritingSession(activeProject.id, paused);
      setActiveWritingSession(paused);
      setNotice("已暂停当前码字会话，返回本章后可继续。");
    }
    setActiveChapter(chapter.id);
    setRestorePosition(null);
    setHistoryComparison(undefined);
    setChapterGuide(
      readChapterGuide(activeProject?.id || "demo-project", chapter.id) ||
        emptyChapterGuide(chapter.id),
    );
    setDraft(
      savedChapters.find((item) => item.id === chapter.id)?.content ??
        (activeProject?.id === "demo-project" && chapter.id === 1
          ? initialDraft
          : ""),
    );
    setView("write");
  };

  const toggleWritingSession = () => {
    if (!activeProject || !currentChapter) {
      setNotice("请先添加一个章节，再开始码字。 ");
      return;
    }
    const now = new Date();
    if (!activeWritingSession) {
      const session: ActiveWritingSession = {
        id: `writing-${Date.now()}`,
        chapterId: activeChapter,
        startedAt: now.toISOString(),
        startWordCount: wordCount,
        accruedSeconds: 0,
        resumedAt: now.toISOString(),
        status: "running",
      };
      saveActiveWritingSession(activeProject.id, session);
      setActiveWritingSession(session);
      setSessionClock(now.getTime());
      return;
    }
    if (activeWritingSession.chapterId !== activeChapter) {
      setNotice(
        `第${activeWritingSession.chapterId}章的码字会话仍在暂停中，请先回到该章节结束它。`,
      );
      return;
    }
    const next =
      activeWritingSession.status === "running"
        ? {
            ...activeWritingSession,
            accruedSeconds: getActiveWritingSeconds(
              activeWritingSession,
              now.getTime(),
            ),
            resumedAt: undefined,
            status: "paused" as const,
          }
        : {
            ...activeWritingSession,
            resumedAt: now.toISOString(),
            status: "running" as const,
          };
    saveActiveWritingSession(activeProject.id, next);
    setActiveWritingSession(next);
    setSessionClock(now.getTime());
  };

  const endWritingSession = () => {
    if (
      !activeProject ||
      !activeWritingSession ||
      activeWritingSession.chapterId !== activeChapter
    )
      return;
    const endedAt = new Date();
    const session: WritingSession = {
      id: activeWritingSession.id,
      chapterId: activeWritingSession.chapterId,
      startedAt: activeWritingSession.startedAt,
      endedAt: endedAt.toISOString(),
      startWordCount: activeWritingSession.startWordCount,
      endWordCount: wordCount,
      activeSeconds: getActiveWritingSeconds(
        activeWritingSession,
        endedAt.getTime(),
      ),
    };
    const nextSessions = [session, ...writingSessions].slice(0, 60);
    saveWritingSessions(activeProject.id, nextSessions);
    saveActiveWritingSession(activeProject.id, null);
    setWritingSessions(nextSessions);
    setActiveWritingSession(null);
    setSessionClock(endedAt.getTime());
    const netWords = session.endWordCount - session.startWordCount;
    setNotice(
      `本次码字已记录：${netWords >= 0 ? "+" : ""}${netWords.toLocaleString()} 字。`,
    );
  };

  const generateContinuation = async () => {
    if (!modelConfig.apiKey.trim()) {
      setNotice("请先在模型与偏好设置中配置 API Key 并选择模型，续写不会修改正文。");
      return;
    }
    setAiBusy(true);
    try {
      const continuation = await generateNovelContinuation(modelConfig, draft, {
        project: activeProject,
        chapters: savedChapters,
        analysis: storyAnalysis,
        library: readLibrary(activeProject?.id || "demo-project"),
        skills: availableSkills(skills),
        charter: creativeCharter,
      });
      setDraft((current) => `${current}\n\n${continuation}`);
      setNotice("已将模型续写插入正文，可继续编辑或撤销。");
    } catch (error) {
      setNotice(
        `续写失败：${error instanceof Error ? error.message : "未知错误"}`,
      );
    } finally {
      setAiBusy(false);
    }
  };

  const saveDraft = async () => {
    if (!activeProject || !currentChapter) {
      setNotice("请先添加一个章节。 ");
      return;
    }
    if (savingRef.current) return;
    const existingChapters = readSavedChapters(activeProject.id);
    const previous = existingChapters.find((chapter) => chapter.id === activeChapter);
    const previousTime = previous ? Date.parse(previous.savedAt) : 0;
    const nextChapter: SavedChapter = {
      id: activeChapter,
      title: currentChapter.title,
      content: draft,
      savedAt: new Date(Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0)).toISOString(),
    };
    const nextSaved = [
      ...existingChapters.filter((item) => item.id !== activeChapter),
      nextChapter,
    ].sort((a, b) => a.id - b.id);
    savingRef.current = true;
    setSaving(true);
    try {
      await saveSavedChapter(
        activeProject.id,
        activeProject.title,
        nextChapter,
      );
      saveSavedChapters(activeProject.id, nextSaved);
      saveChapterVersion(activeProject.id, { ...nextChapter, wordCount });
      const nextProjects = readProjects().map((project): NovelProject => project.id !== activeProject.id ? project : {
        ...project,
        chapters: project.chapters.map((chapter) => chapter.id !== activeChapter ? chapter : {
          ...chapter, words: wordCount.toLocaleString(), status: "ready",
        }),
      });
      saveProjects(nextProjects);
      setProjects(nextProjects);
      if (visibleProjectId.current === activeProject.id) {
        setSavedChapters(nextSaved);
        setNotice(copy.saved);
      }
      void recordChapterSave(activeProject.id, previous, nextChapter)
        .then(() => analyzeSaveReport(activeProject.id, previous, nextChapter, modelConfig, creativeCharter))
        .catch(() => {
          if (visibleProjectId.current === activeProject.id) setNotice(copy.reportError);
        });
      void runStoryAgent(nextSaved, "save");
    } catch (error) {
      setNotice(
        `保存失败，正文仍在编辑器中：${error instanceof Error ? error.message : "未知错误"}`,
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const openHistory = (chapter = currentChapter) => {
    if (!activeProject || !chapter) {
      setNotice("请先添加并保存一个章节。");
      return;
    }
    setHistory(readChapterHistory(activeProject.id, chapter.id));
    setHistoryChapter(chapter);
  };

  const compareHistory = (before: ChapterVersion, after: SavedChapter) => {
    if (historyChapter && historyChapter.id !== activeChapter) selectChapter(historyChapter);
    comparisonKey.current += 1;
    setHistoryComparison({ before, after, key: comparisonKey.current });
    setHistoryChapter(undefined);
    setRightPanel("insight");
    setView("write");
  };

  const restoreVersion = (version: ChapterVersion) => {
    if (historyChapter && historyChapter.id !== activeChapter) selectChapter(historyChapter);
    setDraft(version.content);
    setHistoryChapter(undefined);
    setNotice("已恢复历史版本到编辑器，请确认后点击保存。");
  };

  const exportProject = () => {
    if (!activeProject) return;
    const chaptersForExport = activeProject.chapters.map((chapter) => ({
      ...chapter,
      content:
        savedChapters.find((item) => item.id === chapter.id)?.content || "",
    }));
    const markdown = `# ${activeProject.title}\n\n${chaptersForExport.map((chapter) => `## 第${chapter.id}章 ${chapter.title}\n\n${chapter.content || "（尚未保存正文）"}`).join("\n\n")}`;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
    );
    link.download = `${activeProject.title}.md`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 0);
    setNotice("已导出 Markdown 文件。");
  };

  const chooseImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImporting(true);
    setImportError("");
    try {
      const text = await importTextFile(file);
      setImportText(text);
      setImportFileName(file.name);
      setImportOpen(true);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "导入失败。");
      setImportOpen(true);
    } finally {
      setImporting(false);
    }
  };

  const applyImport = (mode: "replace" | "append") => {
    if (!importText) return;
    setDraft((current) =>
      mode === "replace"
        ? importText
        : `${current.trimEnd()}${current.trim() ? "\n\n" : ""}${importText}`,
    );
    setImportOpen(false);
    setImportText("");
    setImportFileName("");
    setNotice(
      mode === "replace"
        ? "已导入并替换当前编辑器内容，请确认后保存。"
        : "已将导入内容追加到编辑器末尾，请确认后保存。",
    );
  };

  useEffect(() => {
    const dialog = creationDialog.current;
    if (!creationMode || !dialog) return;
    dialog.showModal();
    creationInput.current?.focus();
    return () => dialog.close();
  }, [creationMode]);

  const openCreation = (mode: "project" | "chapter", trigger: HTMLButtonElement) => {
    creationTrigger.current = trigger;
    setCreationTitle("");
    setCreationMode(mode);
  };

  const dismissCreation = () => {
    creationDialog.current?.close();
    setCreationMode(null);
    creationTrigger.current?.focus();
  };

  function openPointerMenu(event: React.MouseEvent<HTMLElement>, trigger: HTMLButtonElement, chapter?: Chapter) {
    event.preventDefault();
    setWorkspaceMenu({ trigger, x: event.clientX, y: event.clientY, chapter });
  }

  const menuTrigger = (chapter?: Chapter) => ({
    onContextMenu: (event: React.MouseEvent<HTMLButtonElement>) => {
      openPointerMenu(event, event.currentTarget, chapter);
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      event.preventDefault();
      openAnchoredMenu(event.currentTarget, chapter);
    },
  });

  function openAnchoredMenu(trigger: HTMLButtonElement, chapter?: Chapter) {
    const bounds = trigger.getBoundingClientRect();
    setWorkspaceMenu({ trigger, x: bounds.left, y: bounds.bottom + 4, chapter });
  }

  function toggleProjectMenu(trigger: HTMLButtonElement) {
    if (workspaceMenu?.trigger === trigger) {
      trigger.focus({ preventScroll: true });
      closeWorkspaceMenu();
    }
    else openAnchoredMenu(trigger);
  }

  async function copyChapterTitle(chapter: Chapter) {
    try {
      await navigator.clipboard.writeText(chapter.title);
      setNotice("已复制章节标题。");
    } catch {
      setNotice("无法访问剪贴板，未能复制章节标题。");
    }
  }

  const createItem = () => {
    const title = creationTitle.trim();
    if (!title) return;
    if (creationMode === "project") {
      const project: NovelProject = {
        id: `project-${Date.now()}`,
        title,
        createdAt: new Date().toISOString(),
        chapters: [],
      };
      const nextProjects = [...projects, project];
      setProjects(nextProjects);
      saveProjects(nextProjects);
      saveActiveProjectId(project.id);
      setActiveProjectId(project.id);
      setActiveChapter(0);
      setRestorePosition(null);
      setHistoryComparison(undefined);
      setChapterGuide(emptyChapterGuide(0));
      setCreativeCharter(readCreativeCharter(project.id));
      setDraft("");
      setSavedChapters([]);
      setStoryAnalysis(null);
      setSkills([]);
      setEditorPreferences(readEditorPreferences(project.id));
      setActiveWritingSession(null);
      setWritingSessions([]);
      setSessionClock(Date.now());
      setView("write");
      setCreationMode(null);
      setCreationTitle("");
      setNotice(`已新建作品「${title}」，现在添加第一章。`);
      return;
    }
    if (creationMode === "chapter" && activeProject) {
      const chapter: Chapter = {
        id: Math.max(0, ...activeProject.chapters.map((item) => item.id), ...(activeProject.deletedChapterIds ?? [])) + 1,
        title,
        words: "草稿",
        status: "draft",
      };
      updateChapters([...activeProject.chapters, chapter]);
      setActiveChapter(chapter.id);
      setRestorePosition(null);
      setHistoryComparison(undefined);
      setChapterGuide(emptyChapterGuide(chapter.id));
      setDraft("");
      setCreationMode(null);
      setCreationTitle("");
      setView("write");
      setNotice(`已添加第${chapter.id}章「${title}」。`);
    }
  };

  const deleteChapter = async (chapter: Chapter) => {
    if (!activeProject || savingRef.current || aiBusy || importing) {
      throw new Error("请等待当前保存、续写或导入完成，再删除章节。");
    }
    const currentProjects = readProjects();
    const project = currentProjects.find(({ id }) => id === activeProject.id);
    const index = project?.chapters.findIndex(({ id }) => id === chapter.id) ?? -1;
    if (!project || index < 0) throw new Error("找不到该章节。");
    const nextProject = {
      ...project,
      chapters: project.chapters.filter(({ id }) => id !== chapter.id),
      deletedChapterIds: [...(project.deletedChapterIds ?? []), chapter.id],
    };
    const nextProjects = currentProjects.map((item) => item.id === nextProject.id ? nextProject : item);
    await saveProjects(nextProjects);
    setProjects(nextProjects);
    setSavedChapters(readSavedChapters(project.id));
    setStoryAnalysis(readStoryAnalysis(project.id));
    if (activeChapter === chapter.id) {
      const neighbor = nextProject.chapters[index] ?? nextProject.chapters[index - 1];
      if (neighbor) selectChapter(neighbor, activeWritingSession?.chapterId !== chapter.id);
      else {
        setActiveChapter(0);
        setDraft("");
        setRestorePosition(null);
        setHistoryComparison(undefined);
        setChapterGuide(emptyChapterGuide(0));
        setView("write");
      }
    }
    if (activeWritingSession?.chapterId === chapter.id) {
      saveActiveWritingSession(project.id, null);
      setActiveWritingSession(null);
    }
    setChapterToDelete(undefined);
    setNotice(`已删除第${chapter.id}章「${chapter.title}」。`);
  };

  const currentSkills = availableSkills(skills);
  const persistSkills = (next: WritingSkill[]) => {
    if (!activeProject) return;
    saveSkills(activeProject.id, next);
    setSkills(next);
  };
  const persistEditorPreferences = (next: EditorPreferences) => {
    if (!activeProject) return;
    saveEditorPreferences(activeProject.id, next);
    setEditorPreferences(next);
  };
  const persistCreativeCharter = (next: CreativeCharter) => {
    if (!activeProject) return;
    saveCreativeCharter(activeProject.id, next);
    setCreativeCharter(next);
    setNotice("创作宪章已保存，后续 Agent 会遵守这些规则。");
  };
  const persistChapterGuide = (next: ChapterGuide) => {
    if (!activeProject) return;
    const guide = { ...next, updatedAt: new Date().toISOString() };
    saveChapterGuide(activeProject.id, guide);
    setChapterGuide(guide);
  };
  const updateMemoryStatus = (memoryId: string, status: StoryMemoryStatus) => {
    if (!activeProject || !storyAnalysis?.memories) return;
    const next = {
      ...storyAnalysis,
      memories: storyAnalysis.memories.map((memory) =>
        memory.id === memoryId
          ? { ...memory, status, updatedAt: new Date().toISOString() }
          : memory,
      ),
    };
    saveStoryAnalysis(activeProject.id, next);
    setStoryAnalysis(next);
  };
  const updateMemory = (memoryId: string, title: string, detail: string) => {
    if (
      !activeProject ||
      !storyAnalysis?.memories ||
      !title.trim() ||
      !detail.trim()
    )
      return;
    const next = {
      ...storyAnalysis,
      memories: storyAnalysis.memories.map((memory) =>
        memory.id === memoryId
          ? {
              ...memory,
              title: title.trim(),
              detail: detail.trim(),
              status: "confirmed" as const,
              origin: "author" as const,
              updatedAt: new Date().toISOString(),
            }
          : memory,
      ),
    };
    saveStoryAnalysis(activeProject.id, next);
    setStoryAnalysis(next);
    setNotice("已将故事记忆改为作者确认的设定。");
  };
  const dismissCheck = (checkId: string) => {
    if (!activeProject || !storyAnalysis) return;
    const dismissedCheckIds = Array.from(
      new Set([...(storyAnalysis.dismissedCheckIds || []), checkId]),
    );
    const next = { ...storyAnalysis, dismissedCheckIds };
    saveStoryAnalysis(activeProject.id, next);
    setStoryAnalysis(next);
    setNotice("已标记为有意改动，后续将不再提示此检查。");
  };
  const openEvidence = (evidence: StoryEvidence) => {
    if ("savedAt" in evidence && "offset" in evidence) {
      setEvidencePreview(evidence as VersionEvidence);
      return;
    }
    const chapter = activeProject?.chapters.find(
      (item) => item.id === evidence.chapterId,
    );
    if (!chapter) {
      setNotice("来源章节当前不可用。");
      return;
    }
    selectChapter(chapter);
    setNotice(`已打开第${chapter.id}章，可核对引用原文。`);
  };
  const adoptWorkshopDecision = (round: WorkshopRound) => {
    if (!activeProject) return "";
    const conclusion =
      [...round.messages]
        .reverse()
        .find((message) => message.phase === "revision") ||
      round.messages[round.messages.length - 1];
    if (!conclusion) {
      setNotice("圆桌尚未形成可采纳的结论。");
      return "";
    }
    const base = storyAnalysis || fallbackAnalysis(savedChapters);
    const existing = base.decisions?.find(
      (decision) => decision.sourceRoundId === round.id,
    );
    if (existing) return existing.id;
    const decision: StoryDecision = {
      id: `decision-${Date.now()}`,
      title: round.brief,
      detail: conclusion.content,
      sourceRoundId: round.id,
      createdAt: new Date().toISOString(),
    };
    const next = {
      ...base,
      decisions: [decision, ...(base.decisions || [])].slice(0, 24),
      updatedAt: new Date().toISOString(),
    };
    saveStoryAnalysis(activeProject.id, next);
    setStoryAnalysis(next);
    setNotice("已采纳为创作决定，后续 Agent 会参考这项取舍。");
    return decision.id;
  };

  const menuChapter = workspaceMenu?.chapter;

  if (!repositoryLocation)
    return (
      <main className="repository-loading">
        <img src={`${import.meta.env.BASE_URL}inkstone.svg`} width={32} height={32} alt="" />
        <strong>正在打开本地作品库…</strong>
        <span>首次启动会将已有作品迁移到 SQLite。</span>
      </main>
    );

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="window-controls" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div className="workspace-name">
          <img src={`${import.meta.env.BASE_URL}inkstone.svg`} width={24} height={24} alt="" />
          <span>墨舟</span>
          <span className="workspace-separator">/</span>
          {activeProject && <button type="button" className="workspace-menu-trigger"
            aria-label={`作品菜单：${activeProject.title}`} aria-haspopup="menu" data-menu-toggle
            aria-expanded={workspaceMenu?.trigger.classList.contains("workspace-menu-trigger") ?? false}
            {...menuTrigger()} onClick={(event) => toggleProjectMenu(event.currentTarget)}>
            <strong>{activeProject.title}</strong>
            <CaretDown size={14} />
          </button>}
        </div>
        <div className="topbar-actions">
          <button
            className="quiet-action"
            onClick={() => void saveDraft()}
            disabled={saving}
          >
            <Check size={17} weight="bold" />
            {saving ? "保存中" : "保存"}
          </button>
          <label
            className={`quiet-action import-action ${importing ? "disabled" : ""}`}
          >
            <FileArrowUp size={16} />
            {importing ? "正在导入" : "导入"}
            <input
              type="file"
              accept=".txt,.md,.doc,.docx,text/plain,text/markdown,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={(event) => void chooseImport(event)}
              disabled={importing}
            />
          </label>
          <WritingSessionSummary
            session={
              activeWritingSession?.chapterId === activeChapter
                ? activeWritingSession
                : null
            }
            wordCount={wordCount}
            elapsedSeconds={
              activeWritingSession?.chapterId === activeChapter
                ? getActiveWritingSeconds(activeWritingSession, sessionClock)
                : 0
            }
            onToggle={toggleWritingSession}
            onEnd={endWritingSession}
            onOpenHistory={() => setWritingHistoryOpen(true)}
          />
          <button className="quiet-action" onClick={() => openHistory()}>
            <ClockCounterClockwise size={17} />
            历史
          </button>
          <button className="quiet-action" onClick={() => setSkillsOpen(true)}>
            <Sparkle size={16} weight="fill" />
            Skills
          </button>
          <button className="quiet-action" onClick={() => setCharterOpen(true)}>
            <BookBookmark size={16} weight="fill" />
            创作宪章
          </button>
          <button className="export-action" onClick={exportProject}>
            <Export size={16} />
            导出
          </button>
          <ToolButton
            icon={GearSix}
            label="模型与偏好设置"
            onClick={() => setSettingsOpen(true)}
          />
        </div>
      </header>
      <div className="workbench">
        <aside className="sidebar" onContextMenu={(event) => {
          // A chapter or project row already supplied its own actions.
          if (!event.defaultPrevented && sidebarProjectMenu.current) {
            openPointerMenu(event, sidebarProjectMenu.current);
          }
        }}>
          <button
            className="new-project"
            onClick={(event) => openCreation("project", event.currentTarget)}
          >
            <Plus size={17} weight="bold" />
            新建作品
          </button>
          <SelectField
            className="project-switcher"
            value={activeProject?.id}
            onChange={(event) => selectProject(event.target.value)}
            aria-label="切换作品"
          >
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.title}
              </option>
            ))}
          </SelectField>
          <nav aria-label="工作区导航">
            {navItems.map(({ label, icon: Icon, view: itemView }) => (
              <button
                key={label}
                className={`nav-item ${view === itemView ? "selected" : ""}`}
                onClick={() => navigate(itemView)}
              >
                <Icon
                  size={19}
                  weight={view === itemView ? "fill" : "regular"}
                />
                {label}
              </button>
            ))}
          </nav>
          <div className="sidebar-rule" />
          <div className="project-label">本书结构</div>
          <button className="tree-row open" ref={sidebarProjectMenu} {...menuTrigger()}
            aria-haspopup="menu" data-menu-toggle onClick={(event) => toggleProjectMenu(event.currentTarget)}>
            <CaretDown size={15} />
            <BookOpen size={16} weight="fill" />
            {activeProject?.title}
            <span className="tree-count">
              {activeProject?.chapters.length || 0}
            </span>
          </button>
          {activeProject?.chapters.map((chapter) => (
            <button
              className={`chapter-row ${chapter.id === activeChapter ? "selected" : ""}`}
              key={chapter.id}
              onClick={() => selectChapter(chapter)}
              {...menuTrigger(chapter)}
              aria-haspopup="menu"
            >
              <span className={`chapter-state ${chapter.status}`} />
              <span>
                第{chapter.id}章 {chapter.title}
              </span>
            </button>
          ))}
          <button
            className="add-chapter"
            onClick={(event) => openCreation("chapter", event.currentTarget)}
          >
            <Plus size={15} />
            添加章节
          </button>
          <div className="sidebar-bottom">
            <button
              className="model-pill"
              onClick={() => setSettingsOpen(true)}
            >
              <span className="status-dot" />
              {modelConfig.model || "选择模型"}
              <CaretDown size={13} />
            </button>
          </div>
        </aside>
        <section className="content-pane">
          {view === "write" && !activeChapter ? (
            <section className="handoff-chapter-list">
              <h2 tabIndex={-1} ref={chapterListTitle}>{copy.chapters}</h2>
              {activeProject?.chapters.length ? <p>{copy.noChapter}</p> : (
                <>
                  <p>添加第一章，开始写作。</p>
                  <button className="primary-action" onClick={(event) => openCreation("chapter", event.currentTarget)}>
                    添加第一章
                  </button>
                </>
              )}
              {activeProject?.chapters.map((chapter) => <button className="chapter-row" key={chapter.id}
                onClick={() => selectChapter(chapter)} {...menuTrigger(chapter)} aria-haspopup="menu">
                {copy.chapter(chapter.id, chapter.title)}
              </button>)}
            </section>
          ) : view === "write" ? (
            <WritingView
              key={`${activeProject?.id}:${Boolean(repositoryLocation)}`}
              {...{
                activeChapter,
                chapterTitle: currentChapter?.title || "未命名章节",
                draft,
                setDraft,
                wordCount,
                aiBusy,
                generateContinuation,
                setChatOpen,
                chatOpen,
                rightPanel,
                setRightPanel,
                storyAnalysis,
                agentBusy,
                modelConfig,
                savedChapters,
                project: activeProject,
                library: readLibrary(activeProject?.id || "demo-project"),
                skills: currentSkills,
                charter: creativeCharter,
                editorPreferences,
                onEditorPreferencesChange: persistEditorPreferences,
                onRunAgent: () => void runStoryAgent(savedChapters, "manual"),
                chapterGuide,
                onChapterGuideChange: persistChapterGuide,
                onMemoryStatusChange: updateMemoryStatus,
                onMemoryEdit: updateMemory,
                onDismissCheck: dismissCheck,
                onOpenEvidence: openEvidence,
                restorePosition,
                onPosition: persistWritingPosition,
                historyComparison,
              }}
            />
          ) : view === "workshop" ? (
            <CreativeWorkshop
              projectId={activeProject?.id || "demo-project"}
              config={modelConfig}
              project={activeProject}
              chapters={savedChapters}
              analysis={storyAnalysis}
              library={readLibrary(activeProject?.id || "demo-project")}
              skills={currentSkills}
              charter={creativeCharter}
              onWrite={() => navigate("write")}
              onAdoptDecision={adoptWorkshopDecision}
            />
          ) : (
            <WorkspaceView
              view={view}
              onWrite={() => navigate("write")}
              analysis={storyAnalysis}
              projectId={activeProject?.id || "demo-project"}
            />
          )}
        </section>
        {workspaceMenu && activeProject && <ContextMenu
          anchor={workspaceMenu}
          label={menuChapter ? copy.chapter(menuChapter.id, menuChapter.title) : activeProject.title}
          actions={menuChapter ? [
            { label: "打开章节", icon: NotePencil, run: () => {
              if (menuChapter.id !== activeChapter) selectChapter(menuChapter);
              else navigate("write");
            } },
            { label: "查看版本历史", icon: ClockCounterClockwise, run: () => openHistory(menuChapter) },
            { label: "复制章节标题", icon: Copy, run: () => void copyChapterTitle(menuChapter) },
            { label: "删除章节", icon: Trash, destructive: true, run: () => setChapterToDelete(menuChapter) },
          ] : [
            { label: "添加章节", icon: Plus, run: () => openCreation("chapter", workspaceMenu.trigger) },
            { label: "创作宪章", icon: BookBookmark, run: () => setCharterOpen(true) },
            { label: "导出作品 Markdown", icon: Export, run: exportProject },
          ]}
          onClose={closeWorkspaceMenu}
        />}
        {chapterToDelete && <DeleteChapterDialog chapter={chapterToDelete}
          onConfirm={() => deleteChapter(chapterToDelete)} onClose={() => setChapterToDelete(undefined)} />}
        {notice && (
          <div className="toast">
            <CheckCircle size={18} weight="fill" />
            {notice}
          </div>
        )}
        {evidencePreview && activeProject && <EvidenceDialog projectId={activeProject.id}
          evidence={evidencePreview} onClose={() => setEvidencePreview(null)} />}
        {settingsOpen && (
          <ModelSettings
            settings={modelSettings}
            environment={modelEnvironment}
            onClose={() => setSettingsOpen(false)}
            onSaved={(nextConfig) => {
              saveModelConfig(nextConfig);
              setModelSettings(nextConfig);
              setSettingsOpen(false);
              setNotice("模型配置已保存到本地。");
            }}
          />
        )}
        {skillsOpen && (
          <SkillManager
            skills={skills}
            onChange={persistSkills}
            onClose={() => setSkillsOpen(false)}
          />
        )}
        {charterOpen && (
          <CreativeCharterModal
            charter={creativeCharter}
            onClose={() => setCharterOpen(false)}
            onSaved={persistCreativeCharter}
          />
        )}
        {historyChapter && (
          <div
            className="modal-backdrop"
            role="presentation"
            onMouseDown={() => setHistoryChapter(undefined)}
          >
            <section
              className="history-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="history-title"
              onKeyDown={(event) => { if (event.key === "Escape") setHistoryChapter(undefined); }}
              onMouseDown={(event) => event.stopPropagation()}
            >
              <header>
                <div>
                  <span>章节版本</span>
                  <h2 id="history-title">{historyChapter.title}</h2>
                </div>
                <button autoFocus onClick={() => setHistoryChapter(undefined)} aria-label={copy.close}>
                  <X size={19} />
                </button>
              </header>
              <div className="history-list">
                {history.length ? (
                  history.map((version) => {
                    const latest = savedChapters.find((chapter) => chapter.id === version.id);
                    return <article key={version.savedAt} className="handoff-history-row">
                      <button onClick={() => restoreVersion(version)}>
                        <b>{copy.version(version.savedAt)}</b>
                        <span>{version.wordCount.toLocaleString()} 字 · 点击恢复到编辑器</span>
                      </button>
                      {latest && latest.savedAt !== version.savedAt && <button
                        onClick={() => compareHistory(version, latest)}>{copy.historicalImpact}</button>}
                    </article>;
                  })
                ) : (
                  <p>保存正文后，这里会保留最近 30 个版本。</p>
                )}
              </div>
            </section>
          </div>
        )}
        {writingHistoryOpen && (
          <div
            className="modal-backdrop"
            role="presentation"
            onMouseDown={() => setWritingHistoryOpen(false)}
          >
            <section
              className="history-modal writing-history-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="writing-history-title"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <header>
                <div>
                  <span>码字记录</span>
                  <h2 id="writing-history-title">{activeProject?.title}</h2>
                </div>
                <button
                  onClick={() => setWritingHistoryOpen(false)}
                  aria-label="关闭"
                >
                  <X size={19} />
                </button>
              </header>
              <div className="history-list">
                {writingSessions.length ? (
                  writingSessions.map((session) => {
                    const netWords =
                      session.endWordCount - session.startWordCount;
                    const speed =
                      session.activeSeconds > 0
                        ? Math.max(
                            0,
                            Math.round(netWords / (session.activeSeconds / 60)),
                          )
                        : 0;
                    return (
                      <div className="writing-history-row" key={session.id}>
                        <b>
                          {new Date(session.endedAt).toLocaleString("zh-CN")}
                        </b>
                        <span>
                          第{session.chapterId}章 · {netWords >= 0 ? "+" : ""}
                          {netWords.toLocaleString()} 字 ·{" "}
                          {Math.floor(session.activeSeconds / 3600)
                            .toString()
                            .padStart(2, "0")}
                          :
                          {Math.floor((session.activeSeconds % 3600) / 60)
                            .toString()
                            .padStart(2, "0")}
                          :
                          {(session.activeSeconds % 60)
                            .toString()
                            .padStart(2, "0")}{" "}
                          · {speed.toLocaleString()} 字/分
                        </span>
                      </div>
                    );
                  })
                ) : (
                  <p>结束一次码字后，这里会保留最近 60 次记录。</p>
                )}
              </div>
            </section>
          </div>
        )}
        {importOpen && (
          <div
            className="modal-backdrop"
            role="presentation"
            onMouseDown={() => setImportOpen(false)}
          >
            <section
              className="import-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="import-title"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <header>
                <div>
                  <span>导入正文</span>
                  <h2 id="import-title">
                    {importError ? "无法导入文件" : importFileName}
                  </h2>
                  <p>
                    {importError ||
                      `已提取 ${importText.replace(/\s/g, "").length.toLocaleString()} 字，将写入当前章节。`}
                  </p>
                </div>
                <button onClick={() => setImportOpen(false)} aria-label="关闭">
                  <X size={19} />
                </button>
              </header>
              {!importError && (
                <div className="import-preview">
                  {importText.slice(0, 800)}
                  {importText.length > 800 ? "…" : ""}
                </div>
              )}
              <footer>
                <button
                  className="secondary-action"
                  onClick={() => setImportOpen(false)}
                >
                  取消
                </button>
                {!importError && (
                  <>
                    <button
                      className="secondary-action"
                      onClick={() => applyImport("append")}
                    >
                      追加到末尾
                    </button>
                    <button
                      className="primary-action"
                      onClick={() => applyImport("replace")}
                    >
                      替换当前正文
                    </button>
                  </>
                )}
              </footer>
            </section>
          </div>
        )}
        {creationMode && (
          <dialog
            ref={creationDialog}
            className="creation-dialog"
            aria-labelledby="create-title"
            onCancel={(event) => {
              event.preventDefault();
              dismissCreation();
            }}
            onClick={(event) => {
              if (event.target === event.currentTarget) dismissCreation();
            }}
          >
            <section className="create-modal">
              <header>
                <div>
                  <span>
                    {creationMode === "project" ? "新作品" : "新章节"}
                  </span>
                  <h2 id="create-title">
                    {creationMode === "project"
                      ? "给作品取个名字"
                      : "给章节取个名字"}
                  </h2>
                </div>
                <button onClick={dismissCreation} aria-label="关闭">
                  <X size={19} />
                </button>
              </header>
              <label>
                名称
                <input
                  ref={creationInput}
                  value={creationTitle}
                  onChange={(event) => setCreationTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                      createItem();
                    }
                  }}
                  placeholder={
                    creationMode === "project"
                      ? "例如：长安夜航"
                      : "例如：旧信与铜钱"
                  }
                />
              </label>
              <footer>
                <button
                  className="secondary-action"
                  onClick={dismissCreation}
                >
                  取消
                </button>
                <button
                  className="primary-action"
                  onClick={createItem}
                  disabled={!creationTitle.trim()}
                >
                  {creationMode === "project" ? "创建作品" : "添加章节"}
                </button>
              </footer>
            </section>
          </dialog>
        )}
      </div>
    </main>
  );
}

export default App;
