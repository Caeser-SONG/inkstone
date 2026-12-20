import { useMemo, useState } from "react";
import type { NovelProject } from "../../types/story";
import type {
  CharacterGroup,
  PersonConflict,
  WorkCharacter,
  WorkStoryline,
} from "../../types/workbench";
import { ModalDialog } from "./ModalDialog";
import { WhiteSelect } from "./WhiteSelect";
import { WhiteIcon } from "./WhiteIcons";

type Props = {
  project: NovelProject;
  characters: WorkCharacter[];
  storylines: WorkStoryline[];
  conflicts: PersonConflict[];
  onSave: (characters: WorkCharacter[]) => void;
  onClearConflicts: () => void;
  onJumpChapter: (chapterIndex: number) => void;
  onClose: () => void;
};

const groupLabels: Record<CharacterGroup, string> = {
  main: "主要",
  support: "配角",
  mentioned: "提及",
};

type CharacterForm = {
  id: string | null;
  name: string;
  role: string;
  group: CharacterGroup;
  line: string;
  firstChapter: number;
  storylines: string[];
};

function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
}

export function CharactersDrawer({
  project,
  characters,
  storylines,
  conflicts,
  onSave,
  onClearConflicts,
  onJumpChapter,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | CharacterGroup>("all");
  const [view, setView] = useState<"list" | "detail">("list");
  const [mode, setMode] = useState<"edit" | "new">("edit");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<CharacterForm | null>(null);
  const [feedback, setFeedback] = useState("");
  const [feedbackKind, setFeedbackKind] = useState<"" | "ok" | "err">("");

  const focusSelector = (selector: string) => {
    window.setTimeout(() => {
      document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    }, 0);
  };

  const storyName = (id: string) => storylines.find((item) => item.id === id)?.name || "";

  const counts = useMemo(
    () => ({
      all: characters.length,
      main: characters.filter((item) => item.group === "main").length,
      support: characters.filter((item) => item.group === "support").length,
      mentioned: characters.filter((item) => item.group === "mentioned").length,
    }),
    [characters],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return characters.filter((character) => {
      if (filter !== "all" && character.group !== filter) return false;
      if (!q) return true;
      const haystack = [
        character.name,
        character.role,
        character.line,
        ...(character.storylines || []).map(storyName),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characters, filter, query, storylines]);

  const openDetail = (character: WorkCharacter) => {
    setView("detail");
    setMode("edit");
    setSelectedId(character.id);
    setForm({
      id: character.id,
      name: character.name,
      role: character.role,
      group: character.group || "support",
      line: character.line,
      firstChapter: Number.isFinite(character.firstChapter) ? character.firstChapter : -1,
      storylines: [...(character.storylines || [])],
    });
    setFeedback("");
    setFeedbackKind("");
    focusSelector('[data-ux="char-jump"]');
  };

  const openNew = () => {
    setView("detail");
    setMode("new");
    setSelectedId(null);
    setForm({
      id: null,
      name: "",
      role: "",
      group: "main",
      line: "",
      firstChapter: 0,
      storylines: [],
    });
    setFeedback("");
    setFeedbackKind("");
    focusSelector("#char-name");
  };

  const backToList = (selector = "#char-search") => {
    setView("list");
    setMode("edit");
    setSelectedId(null);
    setForm(null);
    focusSelector(selector);
  };

  const updateForm = <K extends keyof CharacterForm>(key: K, value: CharacterForm[K]) => {
    setForm((current) => (current ? { ...current, [key]: value } : current));
  };

  const saveCharacter = () => {
    if (!form) return;
    const name = form.name.trim();
    if (!name) {
      setFeedback("请填写人物姓名。");
      setFeedbackKind("err");
      focusSelector("#char-name");
      return;
    }
    const group = form.group;
    const roleInput = form.role.trim();
    const role = roleInput || groupLabels[group];
    const line = form.line.trim();
    const first = Number.isFinite(form.firstChapter) ? form.firstChapter : 0;
    const sids = [...form.storylines];
    const now = new Date().toISOString();
    let next: WorkCharacter[];
    let finalId: string;
    if (mode === "new") {
      finalId = uid("char");
      const fields: string[] = ["name", "group", "firstChapter"];
      if (roleInput) fields.push("role");
      if (line) fields.push("line");
      if (sids.length) fields.push("storylines");
      const created: WorkCharacter = {
        id: finalId,
        name,
        role,
        group,
        line,
        firstChapter: first,
        storylines: sids,
        authorEdited: true,
        authorFields: fields,
        updatedAt: now,
      };
      next = [...characters, created];
      setSelectedId(finalId);
      setMode("edit");
      setFeedback("已创建并保存到本机。");
      setFeedbackKind("ok");
    } else {
      const existing = characters.find((item) => item.id === selectedId);
      if (!existing) {
        setFeedback("找不到该人物，可能已被移除。");
        setFeedbackKind("err");
        return;
      }
      const changed: string[] = [];
      if (existing.name !== name) changed.push("name");
      if (existing.role !== role || (existing.role || "") !== roleInput && roleInput) changed.push("role");
      if (existing.group !== group) changed.push("group");
      if (existing.line !== line) changed.push("line");
      if (existing.firstChapter !== first) changed.push("firstChapter");
      if (JSON.stringify([...(existing.storylines || [])].sort()) !== JSON.stringify([...sids].sort())) changed.push("storylines");
      finalId = existing.id;
      const authorFields = Array.from(new Set([...(existing.authorFields || []), ...changed]));
      next = characters.map((item) =>
        item.id === existing.id
          ? {
              ...item,
              name,
              role,
              group,
              line,
              firstChapter: first,
              storylines: sids,
              authorEdited: true,
              authorFields,
              updatedAt: now,
            }
          : item,
      );
      setFeedback("已保存修改到本机。");
      setFeedbackKind("ok");
    }
    onSave(next);
    setForm({
      id: finalId,
      name,
      role,
      group,
      line,
      firstChapter: first,
      storylines: sids,
    });
    focusSelector('[data-ux="char-save"]');
  };

  return (
    <ModalDialog
      open
      mode="characters"
      className="drawer mode-characters"
      labelledBy="drawer-title"
      initialFocus="#char-search"
      onClose={onClose}
    >
      <div className="drawer-head">
        <div>
          <span className="eyebrow">工作台 · 人物</span>
          <h2 id="drawer-title">人物</h2>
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
        {view === "detail" && form ? (
          <div className="drawer-scroll">
            <button className="detail-back" type="button" data-ux="char-back" onClick={() => backToList("#char-search")}>
              <WhiteIcon name="left" size={14} />
              所有人物
            </button>
            <div className="detail-form" id="char-form">
              <label className="field">
                <span>姓名</span>
                <input
                  id="char-name"
                  type="text"
                  value={form.name}
                  placeholder="角色姓名"
                  autoComplete="off"
                  onChange={(event) => updateForm("name", event.target.value)}
                />
              </label>
              <label className="field">
                <span>身份标签</span>
                <input
                  id="char-role"
                  type="text"
                  value={form.role}
                  placeholder="如：主角、关键同伴、被提及"
                  autoComplete="off"
                  onChange={(event) => updateForm("role", event.target.value)}
                />
              </label>
              <fieldset className="fieldset field">
                <legend>分组</legend>
                <div className="radio-row">
                  {(Object.keys(groupLabels) as CharacterGroup[]).map((key) => (
                    <label className="radio-pill" key={key}>
                      <input
                        type="radio"
                        name="char-group"
                        value={key}
                        checked={form.group === key}
                        onChange={() => updateForm("group", key)}
                      />
                      {groupLabels[key]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="field">
                <span>一句话</span>
                <textarea
                  id="char-line"
                  rows={3}
                  value={form.line}
                  placeholder="用一句话说清这个人物"
                  onChange={(event) => updateForm("line", event.target.value)}
                />
              </label>
              <div className="field">
                <span>首次登场</span>
                <WhiteSelect
                  id="char-first"
                  ariaLabel="首次登场"
                  value={String(form.firstChapter)}
                  options={[
                    ...project.chapters.map((chapter, index) => ({
                      value: String(index),
                      label: `第 ${index + 1} 章 · ${chapter.title}`,
                    })),
                    { value: "-1", label: "尚未登场" },
                  ]}
                  onChange={(value) => updateForm("firstChapter", Number(value))}
                />
              </div>
              <fieldset className="fieldset field">
                <legend>关联故事线</legend>
                <div className="check-grid">
                  {storylines.length ? (
                    storylines.map((storyline) => (
                      <label className="radio-pill" key={storyline.id}>
                        <input
                          type="checkbox"
                          name="char-story"
                          value={storyline.id}
                          checked={form.storylines.includes(storyline.id)}
                          onChange={(event) =>
                            updateForm(
                              "storylines",
                              event.target.checked
                                ? [...form.storylines, storyline.id]
                                : form.storylines.filter((id) => id !== storyline.id),
                            )
                          }
                        />
                        {storyline.name}
                      </label>
                    ))
                  ) : (
                    <span className="detail-note">当前作品还没有故事线，可先在故事线面板中新增。</span>
                  )}
                </div>
              </fieldset>
              <div className="detail-actions">
                <button className="btn-primary" type="button" data-ux="char-save" onClick={saveCharacter}>
                  {mode === "new" ? "创建人物" : "保存修改"}
                </button>
                <button
                  className="btn-soft"
                  type="button"
                  data-ux="char-jump"
                  disabled={form.firstChapter < 0}
                  onClick={() => onJumpChapter(form.firstChapter)}
                >
                  跳到首次登场
                </button>
              </div>
              <p className={`feedback ${feedbackKind}`} id="char-feedback" role="status">
                {feedback}
              </p>
              <p className="detail-note">
                {mode === "new"
                  ? `新建人物会保存到当前作品《${project.title}》，并写入本机存储。`
                  : `修改会保存到当前作品《${project.title}》，重开后保留。`}
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="drawer-tools">
              <label className="search-input">
                <WhiteIcon name="search" size={16} />
                <input
                  id="char-search"
                  type="search"
                  placeholder="搜索姓名、身份或一句话"
                  aria-label="搜索人物"
                  value={query}
                  autoComplete="off"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              <div className="filters" role="group" aria-label="筛选人物">
                {(
                  [
                    ["all", "全部"],
                    ["main", "主要"],
                    ["support", "配角"],
                    ["mentioned", "提及"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    className="filter-chip"
                    type="button"
                    key={key}
                    data-ux="char-filter"
                    data-char-filter={key}
                    aria-pressed={filter === key}
                    onClick={() => {
                      setFilter(key);
                      focusSelector(`[data-char-filter="${key}"]`);
                    }}
                  >
                    {label} {counts[key]}
                  </button>
                ))}
              </div>
            </div>
            <div className="drawer-scroll" id="char-scroll">
              <div id="char-list">
                {!characters.length ? (
                  <div className="drawer-empty">
                    <strong>还没有人物</strong>
                    把登场角色记在这里，写作时可随时回查身份、首次登场与关联故事线。
                    <br />
                    <button className="btn-primary btn-sm" type="button" data-ux="char-new" onClick={openNew}>
                      ＋ 新建人物
                    </button>
                  </div>
                ) : !filtered.length ? (
                  <div className="drawer-empty">
                    <strong>没有找到匹配的人物</strong>
                    试试其他姓名、身份或一句话关键词。
                    <br />
                    <button
                      className="btn-soft btn-sm"
                      type="button"
                      data-ux="char-clear"
                      onClick={() => {
                        setQuery("");
                        setFilter("all");
                        focusSelector("#char-search");
                      }}
                    >
                      清除搜索与筛选
                    </button>
                  </div>
                ) : (
                  filtered.map((character) => {
                    const stories = (character.storylines || []).map(storyName).filter(Boolean);
                    const first =
                      character.firstChapter >= 0 && project.chapters[character.firstChapter]
                        ? `首次登场 · 第 ${character.firstChapter + 1} 章`
                        : "尚未登场";
                    return (
                      <article className="char-card" key={character.id}>
                        <button
                          className="char-main"
                          type="button"
                          data-ux="char-open"
                          data-char-open={character.id}
                          onClick={() => openDetail(character)}
                        >
                          <span className="char-top">
                            <strong>{character.name}</strong>
                            <span className="tag">{character.role || groupLabels[character.group] || "人物"}</span>
                            <span className="char-first">{first}</span>
                          </span>
                          <p className="char-line">{character.line || "还没有写一句话简介。"}</p>
                          <span className="char-story">
                            {stories.length ? (
                              <>
                                <b>故事线</b> · {stories.join("、")}
                              </>
                            ) : (
                              <>
                                <b>故事线</b> · 暂未关联
                              </>
                            )}
                          </span>
                        </button>
                      </article>
                    );
                  })
                )}
              </div>
            </div>
            <div className="drawer-foot">
              <span className="drawer-count">
                共 {characters.length} 位人物 · 归属《{project.title}》
              </span>
              <button className="btn-primary btn-sm" type="button" data-ux="char-new" onClick={openNew}>
                ＋ 新建人物
              </button>
            </div>
          </>
        )}
      </div>
    </ModalDialog>
  );
}
