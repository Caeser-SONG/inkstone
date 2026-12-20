import { useEffect, useMemo, useState } from "react";
import type { NovelProject } from "../../types/story";
import type {
  PersonConflict,
  StorylineStatus,
  WorkCharacter,
  WorkStoryline,
} from "../../types/workbench";
import { ModalDialog } from "./ModalDialog";
import { WhiteIcon } from "./WhiteIcons";

type Props = {
  project: NovelProject;
  storylines: WorkStoryline[];
  characters: WorkCharacter[];
  conflicts: PersonConflict[];
  currentChapterIndex: number;
  onSave: (storylines: WorkStoryline[]) => void;
  onClearConflicts: () => void;
  onJumpChapter: (chapterIndex: number) => void;
  onClose: () => void;
};

const statusLabels: Record<StorylineStatus, string> = {
  active: "进行中",
  pending: "待回收",
  done: "已回收",
};

function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
}
const pad = (index: number) => String(index + 1).padStart(2, "0");

export function StorylinesDrawer({
  project,
  storylines,
  characters,
  conflicts,
  currentChapterIndex,
  onSave,
  onClearConflicts,
  onJumpChapter,
  onClose,
}: Props) {
  const [view, setView] = useState<"list" | "new">("list");
  const [statusMenu, setStatusMenu] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [draftStatus, setDraftStatus] = useState<StorylineStatus>("active");
  const [selectedChars, setSelectedChars] = useState<string[]>([]);
  const [selectedNodes, setSelectedNodes] = useState<number[]>([]);
  const [feedback, setFeedback] = useState("");
  const [feedbackKind, setFeedbackKind] = useState<"" | "ok" | "err">("");

  const focusSelector = (selector: string) => {
    window.setTimeout(() => {
      document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    }, 0);
  };

  useEffect(() => {
    if (!statusMenu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        const id = statusMenu;
        setStatusMenu(null);
        focusSelector(`[data-story-status="${id}"]`);
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const options = Array.from(document.querySelectorAll<HTMLButtonElement>(".status-menu .status-opt"));
        if (!options.length) return;
        event.preventDefault();
        const index = options.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
        options[next]?.focus({ preventScroll: true });
      }
    };
    const onOutside = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (target.closest(".status-menu") || target.closest("[data-story-status]")) return;
      setStatusMenu(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onOutside, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onOutside, true);
    };
  }, [statusMenu]);

  const summary = useMemo(() => {
    const active = storylines.filter((item) => item.status === "active").length;
    const pending = storylines.filter((item) => item.status === "pending").length;
    const done = storylines.filter((item) => item.status === "done").length;
    return `共 ${storylines.length} 条故事线 · 进行中 ${active} / 待回收 ${pending} / 已回收 ${done}`;
  }, [storylines]);

  const setStoryStatus = (id: string, status: StorylineStatus) => {
    const now = new Date().toISOString();
    const next = storylines.map((storyline) =>
      storyline.id === id
        ? {
            ...storyline,
            status,
            authorEdited: true,
            authorFields: Array.from(new Set([...(storyline.authorFields || []), "status"])),
            updatedAt: now,
          }
        : storyline,
    );
    onSave(next);
    setStatusMenu(null);
    focusSelector(`[data-story-status="${id}"]`);
  };

  const openNew = () => {
    setView("new");
    setStatusMenu(null);
    setName("");
    setDraftStatus("active");
    setSelectedChars([]);
    setSelectedNodes([]);
    setFeedback("");
    setFeedbackKind("");
    focusSelector("#story-name");
  };

  const backToList = () => {
    setView("list");
    setStatusMenu(null);
    setFeedback("");
    focusSelector("#story-new");
  };

  const saveStoryline = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setFeedback("请填写故事线名称。");
      setFeedbackKind("err");
      focusSelector("#story-name");
      return;
    }
    const nodes = Array.from(new Set(selectedNodes.filter(Number.isFinite))).sort((a, b) => a - b);
    const fields = ["name", "status"];
    if (selectedChars.length) fields.push("characters");
    if (nodes.length) fields.push("nodes");
    const created: WorkStoryline = {
      id: uid("sl"),
      name: trimmed,
      status: draftStatus,
      characters: [...selectedChars],
      nodes,
      authorEdited: true,
      authorFields: fields,
      updatedAt: new Date().toISOString(),
    };
    onSave([...storylines, created]);
    setView("list");
    setStatusMenu(null);
    setFeedback("");
    setFeedbackKind("");
    focusSelector(`[data-story-status="${created.id}"]`);
  };

  return (
    <ModalDialog
      open
      mode="storylines"
      className="drawer mode-storylines"
      labelledBy="drawer-title"
      initialFocus="#story-new"
      onClose={onClose}
    >
      <div className="drawer-head">
        <div>
          <span className="eyebrow">工作台 · 故事线</span>
          <h2 id="drawer-title">故事线</h2>
        </div>
        <button className="round" type="button" data-ux="drawer-close" onClick={onClose} aria-label="关闭抽屉">
          <WhiteIcon name="close" size={14} />
        </button>
      </div>
      <div className="drawer-body">
        {conflicts.length > 0 && (
          <div className="conflict-banner" role="status">
            <div>
              <strong>Agent 抽取结果与作者手改有 {conflicts.length} 处冲突，已保留作者版本：</strong>
              <ul>
                {conflicts.slice(0, 3).map((conflict) => (
                  <li key={conflict.id}>{conflict.message}</li>
                ))}
              </ul>
            </div>
            <button className="btn-soft btn-sm" type="button" onClick={onClearConflicts}>
              知道了
            </button>
          </div>
        )}
        {view === "new" ? (
          <div className="drawer-scroll">
            <button className="detail-back" type="button" data-ux="story-back" onClick={backToList}>
              <WhiteIcon name="left" size={14} />
              所有故事线
            </button>
            <div className="story-form" id="story-form">
              <label className="field">
                <span>名称</span>
                <input
                  id="story-name"
                  type="text"
                  value={name}
                  placeholder="例如：父亲失踪与三块七小票"
                  autoComplete="off"
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <fieldset className="fieldset field">
                <legend>状态</legend>
                <div className="radio-row">
                  {(Object.keys(statusLabels) as StorylineStatus[]).map((key) => (
                    <label className="radio-pill" key={key}>
                      <input
                        type="radio"
                        name="story-status"
                        value={key}
                        checked={draftStatus === key}
                        onChange={() => setDraftStatus(key)}
                      />
                      {statusLabels[key]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="fieldset field">
                <legend>关联人物</legend>
                <div className="check-grid">
                  {characters.length ? (
                    characters.map((character) => (
                      <label className="radio-pill" key={character.id}>
                        <input
                          type="checkbox"
                          name="story-char"
                          value={character.id}
                          checked={selectedChars.includes(character.id)}
                          onChange={(event) =>
                            setSelectedChars(
                              event.target.checked
                                ? [...selectedChars, character.id]
                                : selectedChars.filter((id) => id !== character.id),
                            )
                          }
                        />
                        {character.name}
                      </label>
                    ))
                  ) : (
                    <span className="detail-note">当前作品还没有人物，可先创建人物。</span>
                  )}
                </div>
              </fieldset>
              <fieldset className="fieldset field">
                <legend>章节节点（按章节顺序排列）</legend>
                <div className="check-grid">
                  {project.chapters.map((chapter, index) => (
                    <label className="radio-pill" key={chapter.id}>
                      <input
                        type="checkbox"
                        name="story-node"
                        value={index}
                        checked={selectedNodes.includes(index)}
                        onChange={(event) =>
                          setSelectedNodes(
                            event.target.checked
                              ? [...selectedNodes, index]
                              : selectedNodes.filter((value) => value !== index),
                          )
                        }
                      />
                      第 {index + 1} 章 {chapter.title}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="drawer-actions">
                <button className="btn-primary" type="button" data-ux="story-save" onClick={saveStoryline}>
                  保存故事线
                </button>
                <button className="btn-soft" type="button" data-ux="story-back" onClick={backToList}>
                  取消
                </button>
              </div>
              <p className={`feedback ${feedbackKind}`} id="story-feedback" role="status">
                {feedback}
              </p>
              <p className="detail-note">故事线归属当前作品《{project.title}》，修改会写入本机存储。</p>
            </div>
          </div>
        ) : (
          <>
            <div className="drawer-scroll" id="story-scroll">
              {!storylines.length ? (
                <div className="drawer-empty">
                  <strong>还没有故事线</strong>
                  把主线与伏笔分组记下，按章节挂上节点，写作时点节点即可跳章。
                  <br />
                  <button className="btn-primary btn-sm" type="button" data-ux="story-new" onClick={openNew}>
                    ＋ 新增故事线
                  </button>
                </div>
              ) : (
                <>
                  <p className="story-summary">{summary}</p>
                  {storylines.map((storyline) => {
                    const status = statusLabels[storyline.status] ? storyline.status : "active";
                    const people = (storyline.characters || [])
                      .map((id) => characters.find((character) => character.id === id))
                      .filter(Boolean) as WorkCharacter[];
                    const nodes = (storyline.nodes || [])
                      .filter((index) => project.chapters[index])
                      .slice()
                      .sort((a, b) => a - b);
                    const menuOpen = statusMenu === storyline.id;
                    return (
                      <article className="story-card" data-story-card={storyline.id} key={storyline.id}>
                        <div className="story-head">
                          <h3>{storyline.name}</h3>
                          <button
                            className="status-chip"
                            type="button"
                            data-ux="story-status"
                            data-story-status={storyline.id}
                            data-status={status}
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            aria-label={`故事线状态：${statusLabels[status]}，点击切换`}
                            onClick={() => {
                              setStatusMenu((current) => (current === storyline.id ? null : storyline.id));
                              if (!menuOpen) focusSelector(`[data-ux="story-set-status"][aria-checked="true"]`);
                            }}
                          >
                            <span className="status-dot" />
                            <span>{statusLabels[status]}</span>
                            <WhiteIcon name="down" size={11} />
                          </button>
                        </div>
                        {menuOpen && (
                          <div className="status-menu" role="menu" aria-label="切换故事线状态">
                            {(Object.keys(statusLabels) as StorylineStatus[]).map((key) => (
                              <button
                                className="status-opt"
                                type="button"
                                role="menuitemradio"
                                aria-checked={status === key}
                                data-ux="story-set-status"
                                data-story-id={storyline.id}
                                data-status={key}
                                key={key}
                                onClick={() => setStoryStatus(storyline.id, key)}
                              >
                                {statusLabels[key]}
                                {status === key && <WhiteIcon name="check" size={13} />}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="story-chars">
                          <span className="story-meta">人物</span>
                          {people.length ? (
                            people.map((character) => (
                              <span className="person-chip" key={character.id}>
                                {character.name}
                              </span>
                            ))
                          ) : (
                            <span className="detail-note">暂未关联人物</span>
                          )}
                        </div>
                        <ol className="story-nodes" aria-label="章节节点">
                          {nodes.length ? (
                            nodes.map((index) => (
                              <li className="story-node" key={index}>
                                <button
                                  className={`node-btn ${index === currentChapterIndex ? "current" : ""}`}
                                  type="button"
                                  data-ux="story-jump"
                                  data-story-jump={index}
                                  aria-label={`跳到第 ${index + 1} 章 ${project.chapters[index].title}`}
                                  onClick={() => onJumpChapter(index)}
                                >
                                  <span className="node-dot" />
                                  <span className="node-num">{pad(index)}</span>
                                  <span className="node-name">{project.chapters[index].title}</span>
                                  <span className="node-go">跳章 ↗</span>
                                </button>
                              </li>
                            ))
                          ) : (
                            <li className="story-node">
                              <span className="detail-note" style={{ display: "block", padding: "5px 0" }}>
                                还没有章节节点，可新增故事线时勾选章节。
                              </span>
                            </li>
                          )}
                        </ol>
                      </article>
                    );
                  })}
                </>
              )}
            </div>
            <div className="drawer-foot">
              <span className="drawer-count">
                共 {storylines.length} 条故事线 · 归属《{project.title}》
              </span>
              <button className="btn-primary btn-sm" type="button" data-ux="story-new" id="story-new" onClick={openNew}>
                ＋ 新增故事线
              </button>
            </div>
          </>
        )}
      </div>
    </ModalDialog>
  );
}
