import { useMemo, useRef, useState } from "react";
import type { ChapterVersion, NovelProject } from "../../types/story";
import {
  firstLineOf,
  formatWhen,
  removeVersionById,
  restoreVersionWithBackup,
  stripDraftIndent,
  versionKey,
} from "../../services/versionService";
import { readWorkVersions } from "../../services/storage";
import { countChars } from "../../services/versionService";
import { ModalDialog } from "./ModalDialog";
import { WhiteSelect } from "./WhiteSelect";
import { WhiteIcon } from "./WhiteIcons";

export type VersionUndo = {
  projectId: string;
  chapterId: number;
  chapterTitle: string;
  previousContent: string;
  backupVersionId: string;
  restoredFromLabel: string;
};

type Props = {
  project: NovelProject;
  initialChapterId: number;
  drafts: Record<number, string>;
  onReplaceDraft: (chapterId: number, content: string) => void;
  onUndoPendingChange: (undo: VersionUndo | null) => void;
  onClose: () => void;
};

export function VersionsModal({
  project,
  initialChapterId,
  drafts,
  onReplaceDraft,
  onUndoPendingChange,
  onClose,
}: Props) {
  const [chapterId, setChapterId] = useState(initialChapterId);
  const [selectedKey, setSelectedKey] = useState<string | null>(() => {
    const list = readWorkVersions(project.id, initialChapterId);
    return list[0] ? versionKey(list[0]) : null;
  });
  const [confirming, setConfirming] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const [undo, setUndo] = useState<VersionUndo | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const restoreRef = useRef<HTMLButtonElement | null>(null);
  const undoRef = useRef<HTMLButtonElement | null>(null);

  const chapter = project.chapters.find((item) => item.id === chapterId) || project.chapters[0];
  const list = useMemo(
    () => readWorkVersions(project.id, chapterId),
    [project.id, chapterId, refreshTick],
  );
  const currentContent = drafts[chapterId] ?? "";
  const curCount = countChars(currentContent);
  const selected = list.find((item) => versionKey(item) === selectedKey) || null;

  const deltaLabel = (version: ChapterVersion) => {
    const delta = version.wordCount - curCount;
    if (delta === 0) return { text: "与当前一致", zero: true };
    return { text: `较当前 ${delta > 0 ? "+" : "−"}${Math.abs(delta).toLocaleString("zh-CN")} 字`, zero: false };
  };

  const focusSoon = (ref: { current: HTMLElement | null }) => {
    window.setTimeout(() => ref.current?.focus({ preventScroll: true }), 0);
  };

  const selectChapter = (nextId: number) => {
    setChapterId(nextId);
    const nextList = readWorkVersions(project.id, nextId);
    setSelectedKey(nextList[0] ? versionKey(nextList[0]) : null);
    setConfirming(false);
    setFeedback("");
    window.setTimeout(() => document.querySelector<HTMLSelectElement>("#ver-chapter")?.focus({ preventScroll: true }), 0);
  };

  const selectVersion = (key: string) => {
    setSelectedKey(key);
    setConfirming(false);
    setFeedback("");
    window.setTimeout(() => {
      document
        .querySelector<HTMLButtonElement>(`[data-ver-select="${CSS.escape(key)}"]`)
        ?.focus({ preventScroll: true });
    }, 0);
  };

  const confirmRestore = () => {
    if (!chapter || !selected) return;
    if (currentContent === selected.content) {
      setConfirming(false);
      setFeedback("当前正文已经与该版本一致，无需恢复。");
      focusSoon(restoreRef);
      return;
    }
    const result = restoreVersionWithBackup(
      project.id,
      chapterId,
      chapter.title,
      currentContent,
      selected,
    );
    onReplaceDraft(chapterId, selected.content);
    const nextUndo: VersionUndo = {
      projectId: project.id,
      chapterId,
      chapterTitle: chapter.title,
      previousContent: currentContent,
      backupVersionId: versionKey(result.backup),
      restoredFromLabel: formatWhen(selected.savedAt),
    };
    setUndo(nextUndo);
    onUndoPendingChange(nextUndo);
    setConfirming(false);
    setFeedback("");
    setSelectedKey(versionKey(result.backup));
    setRefreshTick((tick) => tick + 1);
    focusSoon(undoRef);
  };

  const applyUndo = (target: VersionUndo | null) => {
    if (!target) return;
    removeVersionById(project.id, target.chapterId, target.backupVersionId);
    onReplaceDraft(target.chapterId, target.previousContent);
    onUndoPendingChange(null);
    setUndo(null);
    setConfirming(false);
    setFeedback("已撤销恢复，正文回到恢复前的内容。");
    const nextList = readWorkVersions(project.id, target.chapterId);
    setChapterId(target.chapterId);
    setSelectedKey(nextList[0] ? versionKey(nextList[0]) : null);
    setRefreshTick((tick) => tick + 1);
    window.setTimeout(() => restoreRef.current?.focus({ preventScroll: true }), 0);
  };

  return (
    <ModalDialog
      open
      mode="versions"
      className="modal mode-versions panel-dialog mode-history"
      labelledBy="modal-title"
      initialFocus="#ver-chapter"
      onClose={onClose}
    >
      <div className="modal-head">
        <div>
          <span className="eyebrow">工作台 · 版本</span>
          <h2 id="modal-title">版本历史</h2>
        </div>
        <button className="round" type="button" onClick={onClose} aria-label="关闭">
          <WhiteIcon name="close" size={14} />
        </button>
      </div>
      <div className="modal-body">
        <div className="versions">
          <div className="ver-side">
            <div className="form-label">章节</div>
            <WhiteSelect
              id="ver-chapter"
              ariaLabel="选择章节"
              value={String(chapterId)}
              options={project.chapters.map((item, index) => ({
                value: String(item.id),
                label: `第 ${index + 1} 章 · ${item.title}`,
              }))}
              onChange={(value) => selectChapter(Number(value))}
            />
            <div className="ver-count">共 {list.length} 个版本 · 最多保留 30 个</div>
            <div className="ver-list" role="list" aria-label="历史版本">
              {list.length ? (
                list.map((version) => {
                  const key = versionKey(version);
                  const delta = deltaLabel(version);
                  return (
                    <button
                      className="ver-item result"
                      type="button"
                      key={key}
                      data-ver-select={key}
                      aria-current={key === selectedKey}
                      onClick={() => selectVersion(key)}
                    >
                      <strong>{formatWhen(version.savedAt)}</strong>
                      <span className="ver-meta">
                        <span>{version.wordCount.toLocaleString("zh-CN")} 字</span>
                        <span className={`ver-delta ${delta.zero ? "zero" : ""}`}>{delta.text}</span>
                        {version.summary && <span className="ver-summary">· {version.summary}</span>}
                      </span>
                      <span className="ver-first">{firstLineOf(version.content, 24)}</span>
                    </button>
                  );
                })
              ) : (
                <p className="ver-empty">这一章还没有历史版本。保存正文或恢复版本后，会在这里留下记录。</p>
              )}
            </div>
          </div>
          <div className="ver-main">
            {selected ? (
              <>
                <div className="ver-main-head">
                  <strong>{formatWhen(selected.savedAt)} 保存</strong>
                  <span>
                    {selected.wordCount.toLocaleString("zh-CN")} 字 · {deltaLabel(selected).text}
                    {selected.summary ? ` · ${selected.summary}` : ""}
                  </span>
                </div>
                <pre className="version-text" tabIndex={0} aria-label="版本正文预览">
                  {stripDraftIndent(selected.content)}
                </pre>
                {undo && undo.chapterId === chapterId && (
                  <div className="ver-undo">
                    <span>已恢复到该版本，当前正文已替换。</span>
                    <button
                      ref={undoRef}
                      className="btn-soft btn-sm"
                      type="button"
                      data-ux="version-undo"
                      onClick={() => applyUndo(undo)}
                    >
                      撤销恢复
                    </button>
                  </div>
                )}
                {confirming && (
                  <div className="ver-confirm" role="alertdialog" aria-label="确认恢复版本">
                    <span>
                      恢复后当前正文会被替换为这个版本；系统会先备份当前正文，可在提示条中撤销。
                    </span>
                    <div className="ver-confirm-row">
                      <button
                        className="btn-ghost btn-sm"
                        type="button"
                        data-ux="version-cancel-confirm"
                        onClick={() => {
                          setConfirming(false);
                          focusSoon(restoreRef);
                        }}
                      >
                        取消
                      </button>
                      <button
                        ref={confirmRef}
                        className="btn-primary btn-sm"
                        type="button"
                        data-ux="version-confirm-restore"
                        onClick={confirmRestore}
                      >
                        确认恢复
                      </button>
                    </div>
                  </div>
                )}
                <div className="ver-foot">
                  <span className="ver-note">恢复只影响当前章正文，不会改动批注与变化确认状态。</span>
                  {!confirming && (
                    <button
                      ref={restoreRef}
                      className="btn-primary"
                      type="button"
                      data-ux="version-restore"
                      onClick={() => {
                        setConfirming(true);
                        setFeedback("");
                        focusSoon(confirmRef);
                      }}
                    >
                      <WhiteIcon name="undo" size={14} />
                      恢复此版本
                    </button>
                  )}
                </div>
                {feedback && (
                  <p className="feedback ok" role="status">
                    {feedback}
                  </p>
                )}
              </>
            ) : (
              <div className="ver-empty">选择左侧一个版本，查看当时的正文并决定是否恢复。</div>
            )}
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}

