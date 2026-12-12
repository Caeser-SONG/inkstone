import { useEffect, useId, useRef } from "react";
import { LinkSimple, X } from "@phosphor-icons/react";
import { handoffCopy as copy } from "../copy/serialHandoff";
import { readEvidenceVersion } from "../services/serialHandoff";
import type { VersionEvidence } from "../types/serialHandoff";
import type { StoryEvidence } from "../types/story";

export type OpenEvidence = (evidence: StoryEvidence) => void;

export function EvidenceLink({ evidence, onOpen, label }: {
  evidence: StoryEvidence;
  onOpen: OpenEvidence;
  label?: string;
}) {
  return <div className="handoff-evidence">
    {label && <b>{label}</b>}
    <p className="handoff-quote">{evidence.excerpt}</p>
    <button type="button" className="evidence-link" onClick={() => onOpen(evidence)}>
      <LinkSimple size={12} />{copy.chapter(evidence.chapterId, evidence.chapterTitle)}
      {"savedAt" in evidence && <time>{copy.version((evidence as VersionEvidence).savedAt)}</time>}
      <span>{copy.original}</span>
    </button>
  </div>;
}

export function EvidencePair({ before, after, onOpen }: {
  before?: VersionEvidence;
  after?: VersionEvidence;
  onOpen: OpenEvidence;
}) {
  return <div className="handoff-pair">
    {before && <EvidenceLink evidence={before} onOpen={onOpen} label={copy.before} />}
    {after && <EvidenceLink evidence={after} onOpen={onOpen} label={copy.after} />}
  </div>;
}

export function EvidenceDialog({ projectId, evidence, onClose }: {
  projectId: string;
  evidence: VersionEvidence;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const highlight = useRef<HTMLElement>(null);
  const version = readEvidenceVersion(projectId, evidence);
  const end = evidence.offset + evidence.excerpt.length;
  const content = version?.content.slice(evidence.offset, end) === evidence.excerpt ? version.content : undefined;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const opener = document.activeElement;
    element.showModal();
    highlight.current?.scrollIntoView({ block: "center" });
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return <dialog ref={dialog} className="history-modal handoff-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header>
      <div>
        <span>{copy.version(evidence.savedAt)}</span>
        <h2 id={titleId}>{copy.chapter(evidence.chapterId, evidence.chapterTitle)}</h2>
      </div>
      <button type="button" aria-label={copy.close} onClick={onClose}><X size={19} /></button>
    </header>
    <div className="handoff-version" tabIndex={0} aria-label={copy.original}>
      {content === undefined && <p>{copy.missingVersion}</p>}
      {content?.slice(0, evidence.offset)}
      <mark ref={highlight}>{evidence.excerpt}</mark>
      {content?.slice(end)}
    </div>
  </dialog>;
}
