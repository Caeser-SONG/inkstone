import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Chapter } from "../types/story";

export function DeleteChapterDialog({ chapter, onConfirm, onClose }: {
  chapter: Chapter;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    cancel.current?.focus();
    return () => element.close();
  }, []);

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await onConfirm();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="creation-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <section className="create-modal delete-chapter-modal">
        <header><h2 id={titleId}>删除章节</h2></header>
        <p id={descriptionId}>
          将第{chapter.id}章「{chapter.title}」从作品中移除。未保存的内容会丢失，已保存的本地备份会保留。
        </p>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button ref={cancel} type="button" className="secondary-action" disabled={busy} onClick={onClose}>取消</button>
          <button type="button" className="primary-action danger-action" disabled={busy} onClick={() => void confirm()}>
            {busy ? "正在删除…" : "确认删除"}
          </button>
        </footer>
      </section>
    </dialog>
  );
}
