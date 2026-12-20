import { useEffect, useRef, useState, type FormEvent } from "react";
import type { NovelProject } from "../../types/story";
import type { ImportPhase } from "../../types/workbench";
import {
  parseImportedText,
  readImportFile,
  sampleManuscript,
  type ParsedImport,
} from "../../services/importWorks";
import { readSavedChapters, readWhiteDrafts, readWritingPosition } from "../../services/storage";
import { countChars } from "../../services/versionService";
import { WhiteIcon } from "./WhiteIcons";

type Props = {
  projects: NovelProject[];
  activeProjectId: string;
  activeChapterId: number;
  focusImportSignal?: number;
  focusNewWorkSignal?: number;
  onClose: () => void;
  onSelectWork: (projectId: string) => void;
  onExportWork: (projectId: string) => void;
  onCreateWork: (title: string) => { ok: boolean; error?: string; project?: NovelProject };
  onImportParsed: (parsed: ParsedImport, filename: string) => Promise<NovelProject>;
  onOpenImported: (projectId: string) => void;
};

const fmt = (value: number) => new Intl.NumberFormat("zh-CN").format(value);
const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export function WorksPanel({
  projects,
  activeProjectId,
  activeChapterId,
  focusImportSignal,
  focusNewWorkSignal,
  onClose,
  onSelectWork,
  onExportWork,
  onCreateWork,
  onImportParsed,
  onOpenImported,
}: Props) {
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  const [newWorkOpen, setNewWorkOpen] = useState(false);
  const [newWorkTitle, setNewWorkTitle] = useState("");
  const [newWorkError, setNewWorkError] = useState("");
  const [notice, setNotice] = useState("");
  const [phase, setPhase] = useState<ImportPhase>("idle");
  const [importFile, setImportFile] = useState("");
  const [importMessage, setImportMessage] = useState("");
  const [importedId, setImportedId] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [importFocus, setImportFocus] = useState(false);
  const tokenRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const focusSelector = (selector: string) => {
    window.setTimeout(() => {
      const element = document.querySelector<HTMLElement>(selector);
      if (element) element.focus({ preventScroll: true });
    }, 0);
  };

  useEffect(() => {
    if (focusImportSignal && focusImportSignal > 0) {
      setImportFocus(true);
      focusSelector("#import-drop");
    }
  }, [focusImportSignal]);

  useEffect(() => {
    if (!focusNewWorkSignal || focusNewWorkSignal <= 0) return;
    setNewWorkOpen(true);
    setNewWorkError("");
    setNotice("");
    const timer = window.setTimeout(() => {
      const input = document.querySelector<HTMLInputElement>("#new-work-title");
      if (!input) return;
      input.scrollIntoView({ block: "nearest" });
      input.focus({ preventScroll: true });
    }, 20);
    return () => window.clearTimeout(timer);
  }, [focusNewWorkSignal]);

  useEffect(() => {
    return () => {
      tokenRef.current++;
    };
  }, []);

  useEffect(() => {
    if (!rowMenu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        const id = rowMenu;
        setRowMenu(null);
        focusSelector(`[data-work-more="${id}"]`);
      }
    };
    const onOutside = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (target.closest(".row-menu") || target.closest("[data-work-more]")) return;
      setRowMenu(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onOutside, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onOutside, true);
    };
  }, [rowMenu]);

  const exportedProject = (projectId: string) => projects.find((item) => item.id === projectId);

  const triggerPick = () => {
    if (phase === "parsing") return;
    inputRef.current?.click();
  };

  const setImportError = (token: number, name: string, message: string) => {
    if (token !== tokenRef.current) return;
    setPhase("error");
    setImportFile(name);
    setImportMessage(message);
    setImportedId("");
    focusSelector(".import-actions button");
  };

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    const token = ++tokenRef.current;
    const name = file.name || "未命名文件";
    const ext = String(name.split(".").pop() || "").toLowerCase();
    const size = Number(file.size) || 0;
    setImportFile(name);
    setImportedId("");
    setNotice("");
    if (!["txt", "md", "doc", "docx"].includes(ext)) {
      setImportError(token, name, "不支持的文件格式：仅支持 .txt、.md、.doc、.docx 文件。");
      return;
    }
    if (size > 20 * 1024 * 1024) {
      setImportError(token, name, "文件超过 20 MB，请拆分后再导入。");
      return;
    }
    setPhase("parsing");
    setImportMessage(
      ext === "doc" || ext === "docx"
        ? "正在解析 Word 文档并提取正文…"
        : "正在读取文本并整理章节…",
    );
    try {
      const [text] = await Promise.all([
        readImportFile(file),
        delay(ext === "doc" || ext === "docx" ? 750 : 500),
      ]);
      if (token !== tokenRef.current) return;
      const parsed = parseImportedText(text, name, ext === "doc" || ext === "docx" ? "md" : ext);
      if (ext === "doc" || ext === "docx") {
        parsed.title = name.replace(/\.[^.]+$/u, "") || parsed.title;
      }
      const project = await onImportParsed(parsed, name);
      if (token !== tokenRef.current) return;
      setPhase("success");
      setImportedId(project.id);
      setImportMessage("");
      focusSelector(".import-actions .btn-primary");
    } catch (error) {
      if (token !== tokenRef.current) return;
      setImportError(
        token,
        name,
        error instanceof Error && error.message
          ? error.message
          : "读取文件失败，请检查文件是否损坏后重试。",
      );
    }
  };

  const handleSample = async () => {
    if (phase === "parsing") return;
    const token = ++tokenRef.current;
    const name = "雨夜归舟.md";
    setImportFile(name);
    setImportedId("");
    setNotice("");
    setPhase("parsing");
    setImportMessage("正在读取示例稿件并整理章节…");
    await delay(650);
    if (token !== tokenRef.current) return;
    try {
      const parsed = parseImportedText(sampleManuscript, name, "md");
      const project = await onImportParsed(parsed, name);
      if (token !== tokenRef.current) return;
      setPhase("success");
      setImportedId(project.id);
      setImportMessage("");
      focusSelector(".import-actions .btn-primary");
    } catch (error) {
      setImportError(
        token,
        name,
        error instanceof Error ? error.message : "读取文件失败，请检查文件是否损坏后重试。",
      );
    }
  };

  const resetImport = (focusSelectorValue = "#import-drop") => {
    tokenRef.current++;
    setPhase("idle");
    setImportFile("");
    setImportMessage("");
    setImportedId("");
    focusSelector(focusSelectorValue);
  };

  const submitNewWork = (event: FormEvent) => {
    event.preventDefault();
    const title = newWorkTitle.trim();
    if (!title) {
      setNewWorkError("请填写作品名。");
      return;
    }
    if (title.length > 30) {
      setNewWorkError("作品名最多 30 个字。");
      return;
    }
    if (projects.some((project) => project.title === title)) {
      setNewWorkError("已有同名作品，请换一个名字。");
      return;
    }
    const result = onCreateWork(title);
    if (!result.ok) {
      setNewWorkError(result.error || "创建失败，请重试。");
      return;
    }
    setNewWorkOpen(false);
    setNewWorkError("");
    setNotice(`已新建《${title}》，点击作品行即可开始写作。`);
    if (result.project) window.setTimeout(() => focusSelector(`[data-work="${result.project!.id}"]`), 30);
  };

  const rowChapterInfo = (project: NovelProject) => {
    let chapterId = activeChapterId;
    if (project.id !== activeProjectId) {
      const pos = readWritingPosition(project.id);
      chapterId =
        pos && project.chapters.some((chapter) => chapter.id === pos.chapterId)
          ? pos.chapterId
          : project.chapters[0]?.id ?? 0;
    }
    const chapterIndex = Math.max(0, project.chapters.findIndex((chapter) => chapter.id === chapterId));
    const chapter = project.chapters[chapterIndex];
    const storedDrafts = readWhiteDrafts(project.id);
    const draft =
      storedDrafts[String(chapter?.id ?? "")] ??
      readSavedChapters(project.id).find((item) => item.id === chapter?.id)?.content ??
      "";
    return {
      title: chapter?.title || "暂无章节",
      words: countChars(draft),
    };
  };

  const importedProject = projects.find((project) => project.id === importedId);

  return (
    <>
      <div className="dlg-head">
        <h2 id="dialog-title">作品</h2>
        <button className="round close-btn" onClick={onClose} aria-label="关闭对话框">
          <WhiteIcon name="close" size={15} />
        </button>
      </div>
      <div className="dialog-body works-body">
        <div id="works-list">
          {projects.map((project, index) => {
            const info = rowChapterInfo(project);
            const menuOpen = rowMenu === project.id;
            return (
              <div className="work-row" key={project.id}>
                <button
                  className="result work-row-main work-result"
                  type="button"
                  data-work={project.id}
                  onClick={() => onSelectWork(project.id)}
                >
                  <span className={`cover ${index === 0 ? "" : "alt"}`}>
                    <WhiteIcon name={index === 0 ? "cover" : "roof"} />
                  </span>
                  <span>
                    <span>{project.title}</span>
                    <small>
                      {project.chapters.length} 章 · {info.title} · {fmt(info.words)} 字
                    </small>
                  </span>
                  <WhiteIcon name={project.id === activeProjectId ? "check" : "right"} size={16} />
                </button>
                <button
                  className="work-more"
                  type="button"
                  data-work-more={project.id}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-label={`《${project.title}》更多操作`}
                  onClick={() => setRowMenu(menuOpen ? null : project.id)}
                >
                  <WhiteIcon name="more" size={16} />
                </button>
                {menuOpen && (
                  <div className="row-menu" role="menu" aria-label={`《${project.title}》更多操作`}>
                    <button
                      className="menu-item"
                      type="button"
                      role="menuitem"
                      data-ux="work-export"
                      data-work-export={project.id}
                      onClick={() => {
                        if (!exportedProject(project.id)) return;
                        setRowMenu(null);
                        onExportWork(project.id);
                      }}
                    >
                      <WhiteIcon name="download" size={16} />
                      <span>导出 Markdown…</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="panel-sep" />
        <div className="works-foot">
          {newWorkOpen ? (
            <form className="new-work-form" id="new-work-form" onSubmit={submitNewWork}>
              <input
                id="new-work-title"
                type="text"
                maxLength={30}
                placeholder="输入作品名，例如：雨夜归舟"
                aria-label="新作品名"
                autoComplete="off"
                value={newWorkTitle}
                onChange={(event) => setNewWorkTitle(event.target.value)}
              />
              <button className="btn-primary btn-sm" type="submit">
                创建
              </button>
              <button
                className="btn-soft btn-sm"
                type="button"
                onClick={() => {
                  setNewWorkOpen(false);
                  setNewWorkError("");
                  focusSelector('[data-ux="new-work-toggle"]');
                }}
              >
                取消
              </button>
            </form>
          ) : (
            <button
              className="btn-primary btn-sm work-foot-btn-primary new-work-btn"
              type="button"
              data-ux="new-work-toggle"
              onClick={() => {
                setNewWorkOpen(true);
                setNewWorkError("");
                setNotice("");
                focusSelector("#new-work-title");
              }}
            >
              <WhiteIcon name="add" size={14} />
              <span>新建作品</span>
            </button>
          )}
          {newWorkError && (
            <p className="feedback err" role="alert">
              {newWorkError}
            </p>
          )}
        </div>
        {notice && (
          <p className="feedback ok" role="status">
            {notice}
          </p>
        )}
        <div
          className={`import-box ${dragOver ? "is-drag" : ""}${importFocus ? " is-focus" : ""}`}
          id="import-box"
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setImportFocus(false);
          }}
          onDragOver={(event) => {
            if (phase === "parsing") return;
            if (!(event.target as Element).closest?.("#import-box")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setDragOver(true);
          }}
          onDragLeave={(event) => {
            if (!(event.currentTarget as Element).contains(event.relatedTarget as Node | null)) {
              setDragOver(false);
            }
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragOver(false);
            if (phase === "parsing") return;
            const file = event.dataTransfer.files?.[0];
            if (file) void handleFile(file);
            else {
              const text = event.dataTransfer.getData("text/plain");
              if (text.trim()) {
                const synthetic = new File([text], "拖入文本.txt", { type: "text/plain" });
                void handleFile(synthetic);
              }
            }
          }}
        >
          {phase === "parsing" ? (
            <div className="import-state" role="status" aria-live="polite">
              <span className="spinner" />
              <div>
                <strong>正在解析《{importFile}》</strong>
                <small>{importMessage || "正在读取并整理章节…"}</small>
              </div>
            </div>
          ) : phase === "success" ? (
            <>
              <div className="import-state ok" role="status" aria-live="polite">
                <WhiteIcon name="check" size={16} />
                <div>
                  <strong>已导入《{importedProject?.title || importFile}》</strong>
                  <small>
                    共 {importedProject?.chapters.length ?? 0} 章 · 约{" "}
                    {fmt(
                      importedProject?.chapters.reduce(
                        (total, chapter) =>
                          total +
                          countChars(
                            readWhiteDrafts(importedProject.id)[String(chapter.id)] ?? "",
                          ),
                        0,
                      ) ?? 0,
                    )}{" "}
                    字，已加入作品列表并写入本机。
                  </small>
                </div>
              </div>
              <div className="import-actions">
                <button
                  className="btn-primary btn-sm"
                  type="button"
                  data-ux="import-open"
                  onClick={() => importedId && onOpenImported(importedId)}
                >
                  打开作品
                </button>
                <button
                  className="btn-soft btn-sm"
                  type="button"
                  data-ux="import-continue"
                  onClick={() => resetImport("#import-drop")}
                >
                  继续导入
                </button>
              </div>
            </>
          ) : phase === "error" ? (
            <>
              <div className="import-state" role="alert">
                <WhiteIcon name="alert" size={16} />
                <div>
                  <strong>无法导入《{importFile || "所选文件"}》</strong>
                  <small>{importMessage}</small>
                </div>
              </div>
              <div className="import-actions">
                <button className="btn-soft btn-sm" type="button" data-ux="import-pick" onClick={triggerPick}>
                  重新选择
                </button>
                <button
                  className="btn-ghost btn-sm"
                  type="button"
                  data-ux="import-sample"
                  onClick={() => void handleSample()}
                >
                  使用示例稿件
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                className="import-drop"
                id="import-drop"
                type="button"
                data-ux="import-pick"
                onClick={triggerPick}
                onFocus={() => setImportFocus(true)}
              >
                <span className="drop-ic">
                  <WhiteIcon name="upload" size={16} />
                </span>
                <span>
                  <b>导入作品</b>
                  <small>拖入或点击选择 txt / md / doc / docx，单个文件最大 20 MB</small>
                </span>
              </button>
              <div className="import-sample">
                <span>没有现成文件？</span>
                <button
                  className="import-link"
                  type="button"
                  data-ux="import-sample"
                  onClick={() => void handleSample()}
                >
                  使用示例稿件
                </button>
              </div>
            </>
          )}
          <input
            id="import-file"
            ref={inputRef}
            type="file"
            accept=".txt,.md,.doc,.docx"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void handleFile(file);
            }}
          />
        </div>
        <p className="panel-note">
          导入与新建的作品都保存在本机；每部作品各自保留人物、故事线、版本与设置。
        </p>
      </div>
    </>
  );
}
