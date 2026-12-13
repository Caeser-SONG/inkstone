import { SelectField } from "./SelectField";
import { useEffect, useReducer, useRef, useState, type FormEvent } from "react";
import { handoffCopy as copy } from "../copy/serialHandoff";
import {
  diffSavedText, listForeshadowing, listSaveReports, markImpactIntentional, previewRevisionImpact,
  readRevisionWork, readWritingHandoff, resolveInboxChange, saveForeshadowing, saveRecap,
  subscribeSerialHandoff, updateRevisionTask, versionEvidence,
} from "../services/serialHandoff";
import type { ChapterRange, Foreshadowing, ImpactTrigger, InboxChange, RevisionImpact } from "../types/serialHandoff";
import type { ModelConfig, NovelProject, SavedChapter } from "../types/story";
import { EvidenceLink, EvidencePair, type OpenEvidence } from "./HandoffEvidence";

export type HistoryComparison = { before: SavedChapter; after: SavedChapter };

export function useHandoffUpdates(projectId?: string) {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  useEffect(() => projectId ? subscribeSerialHandoff(projectId, refresh) : undefined, [projectId]);
}

function useHandoffAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(false);
    try {
      await action();
      return true;
    } catch {
      setError(true);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function ChapterHandoff({ project, chapterId, draft, onOpen }: {
  project: NovelProject;
  chapterId: number;
  draft: string;
  onOpen: OpenEvidence;
}) {
  const handoff = readWritingHandoff(project, chapterId, draft);
  const [recap, setRecap] = useState(handoff.recap ?? "");
  const [saved, setSaved] = useState(false);
  const action = useHandoffAction();

  return <>
    {handoff.previousEnding && <div className="chapter-context">
      <EvidenceLink evidence={handoff.previousEnding} label={copy.previousEnding} onOpen={onOpen} />
    </div>}
    <form className="handoff-form" onSubmit={async (event) => {
      event.preventDefault();
      setSaved(await action.run(() => saveRecap(project.id, chapterId, recap)));
    }}>
      <label>{copy.recap}<textarea value={recap} onChange={(event) => { setRecap(event.target.value); setSaved(false); }} /></label>
      <div className="memory-actions">
        <button disabled={action.busy || recap === (handoff.recap ?? "")}>{copy.saveRecap}</button>
      </div>
      {saved && <span role="status">{copy.recapSaved}</span>}
      {action.error && <p role="alert">{copy.recapError}</p>}
    </form>
    {handoff.facts.length > 0 && <div className="chapter-context">
      <b>{copy.confirmedFacts}</b>
      {handoff.facts.map((fact) => <article key={fact.id}>
        <p><strong>{fact.title}</strong> · {fact.detail}</p>
        {fact.evidence[0] && <EvidenceLink evidence={fact.evidence[0]} onOpen={onOpen} />}
      </article>)}
    </div>}
    {handoff.dueForeshadowing.length > 0 && <div className="chapter-context">
      <b>{copy.due}</b>
      {handoff.dueForeshadowing.map((thread) => <article key={thread.id}>
        <p><strong>{thread.title}</strong></p>
        <EvidenceLink evidence={thread.latestMention} onOpen={onOpen} />
      </article>)}
    </div>}
  </>;
}

type ChooseImpact = (trigger: ImpactTrigger) => void;
type ResolveChange = Parameters<typeof resolveInboxChange>[3];

function InboxCard({ change, onResolve, onOpen, onImpact }: {
  change: InboxChange;
  onResolve: (resolution: ResolveChange) => Promise<unknown>;
  onOpen: OpenEvidence;
  onImpact: ChooseImpact;
}) {
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(change.subject);
  const [detail, setDetail] = useState(change.detail);
  const action = useHandoffAction();
  const submit = (resolution: ResolveChange) => void action.run(() => onResolve(resolution));

  return <article className={`change-item ${change.kind === "conflict" || change.kind === "inference" ? "warning" : change.kind === "fact-added" ? "added" : "updated"}`}>
    <b>{copy.changeKind[change.kind]} · {change.resolution?.subject ?? change.subject}</b>
    <p>{change.resolution?.detail ?? change.detail}</p>
    <p>{copy.changeStatus[change.status]}</p>
    <EvidencePair {...change} onOpen={onOpen} />
    {change.status === "pending" && (editing ?
      <form className="handoff-form" onSubmit={(event) => { event.preventDefault(); submit({ type: "confirm", subject, detail }); }}>
        <label>{copy.subject}<input autoFocus value={subject} onChange={(event) => setSubject(event.target.value)} required /></label>
        <label>{copy.detail}<textarea value={detail} onChange={(event) => setDetail(event.target.value)} required /></label>
        <div className="memory-actions">
          <button disabled={action.busy || !subject.trim() || !detail.trim()}>{copy.editConfirm}</button>
          <button type="button" disabled={action.busy} onClick={() => setEditing(false)}>{copy.cancel}</button>
        </div>
      </form> : <div className="memory-actions">
        <button disabled={action.busy} onClick={() => submit({ type: "confirm" })}>{copy.confirm}</button>
        <button disabled={action.busy} onClick={() => setEditing(true)}>{copy.editChange}</button>
        <button disabled={action.busy} onClick={() => submit({ type: "ignore" })}>{copy.ignore}</button>
        {change.kind === "conflict" && <button disabled={action.busy} onClick={() => submit({ type: "intentional" })}>{copy.intentional}</button>}
      </div>)}
    {(change.before || change.after) && <div className="memory-actions">
      <button onClick={() => onImpact({ ...change, ...change.resolution })}>{copy.impact}</button>
    </div>}
    {action.error && <p role="alert">{copy.inboxError}</p>}
  </article>;
}

function SaveInbox({ projectId, chapterId, hasModel, onOpen, onImpact }: {
  projectId: string;
  chapterId: number;
  hasModel: boolean;
  onOpen: OpenEvidence;
  onImpact: ChooseImpact;
}) {
  const reports = listSaveReports(projectId, chapterId);
  const [selectedId, setSelectedId] = useState("");
  const report = reports.find(({ id }) => id === selectedId) ?? reports[0];

  return <section className="change-section handoff-section">
    <h3 className="section-title">{copy.inbox}</h3>
    {!report ? <p>{copy.noReports}</p> : <>
      <label>{copy.reportVersion}
        <SelectField value={selectedId && report.id === selectedId ? selectedId : ""} onChange={(event) => setSelectedId(event.target.value)}>
          <option value="">{copy.version(reports[0].savedAt)}</option>
          {reports.slice(1).map(({ id, savedAt }) => <option key={id} value={id}>{copy.version(savedAt)}</option>)}
        </SelectField>
      </label>
      <p role="status">{!hasModel && report.analysis === "not-run" ? copy.inboxNoModel : copy.analysis[report.analysis]}</p>
      {report.textChanges.length > 0 ? <details open={report.analysis !== "complete"} key={report.id}>
        <summary>{copy.textDiff}</summary>
        {report.textChanges.map((change, index) => <article key={index} className="change-item">
          <b>{copy.textKind[change.kind]}</b>
          <EvidencePair {...change} onOpen={onOpen} />
          <div className="memory-actions">
            <button onClick={() => onImpact({ ...change, subject: "", detail: "" })}>{copy.impact}</button>
          </div>
        </article>)}
      </details> : <p>{copy.unchanged}</p>}
      {report.changes.length === 0 && report.analysis === "complete" && <p>{copy.noCandidates}</p>}
      {report.changes.map((change) => <InboxCard key={change.id} change={change} onOpen={onOpen}
        onImpact={onImpact} onResolve={(resolution) => resolveInboxChange(projectId, report.id, change.id, resolution)} />)}
    </>}
  </section>;
}

function RangeFields({ project, start, end, setStart, setEnd }: {
  project: NovelProject;
  start: string;
  end: string;
  setStart: (value: string) => void;
  setEnd: (value: string) => void;
}) {
  const options = project.chapters.map((chapter) => <option key={chapter.id} value={chapter.id}>
    {copy.chapter(chapter.id, chapter.title)}
  </option>);
  return <div className="handoff-pair">
    <label>{copy.rangeStart}<SelectField value={start} onChange={(event) => setStart(event.target.value)}>
      <option value="">{copy.allChapters}</option>{options}
    </SelectField></label>
    <label>{copy.rangeEnd}<SelectField value={end} onChange={(event) => setEnd(event.target.value)}>
      <option value="">{copy.allChapters}</option>{options}
    </SelectField></label>
  </div>;
}

function chapterRange(project: NovelProject, start: string, end: string): ChapterRange | undefined | null {
  if (!start && !end) return undefined;
  const from = project.chapters.findIndex(({ id }) => String(id) === start);
  const to = project.chapters.findIndex(({ id }) => String(id) === end);
  return from >= 0 && to >= from ? { startChapterId: Number(start), endChapterId: Number(end) } : null;
}

function uniqueExcerpt(saved: SavedChapter | undefined, value: string) {
  if (!saved || !value) return;
  const offset = saved.content.indexOf(value);
  return offset >= 0 && saved.content.indexOf(value, offset + 1) === -1 ? versionEvidence(saved, value, offset) : undefined;
}

function ThreadForm({ project, thread, saved, onClose }: {
  project: NovelProject;
  thread?: Foreshadowing;
  saved?: SavedChapter;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(thread?.title ?? "");
  const [status, setStatus] = useState<Foreshadowing["status"]>(thread?.status ?? "open");
  const [start, setStart] = useState(String(thread?.expected?.startChapterId ?? ""));
  const [end, setEnd] = useState(String(thread?.expected?.endChapterId ?? ""));
  const [excerpt, setExcerpt] = useState("");
  const [payoffExcerpt, setPayoffExcerpt] = useState("");
  const [validation, setValidation] = useState("");
  const action = useHandoffAction();

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidation("");
    const expected = chapterRange(project, start, end);
    if (expected === null) return setValidation(copy.invalidRange);
    const evidence = uniqueExcerpt(saved, excerpt);
    const planted = thread?.planted ?? evidence;
    const payoff = status === "resolved"
      ? payoffExcerpt ? uniqueExcerpt(saved, payoffExcerpt) : thread?.payoff
      : undefined;
    if (!planted || (excerpt && !evidence) || (status === "resolved" && !payoff)) return setValidation(copy.invalidExcerpt);
    if (await action.run(() => saveForeshadowing(project, {
      id: thread?.id, title, status, expected, planted, payoff,
      latestMention: payoff ?? evidence ?? thread?.latestMention ?? planted,
    }))) onClose();
  };

  return <form className="handoff-form" onSubmit={onSubmit}>
    <label>{copy.threadTitle}<input autoFocus value={title} required onChange={(event) => setTitle(event.target.value)} /></label>
    <label>{copy.status}<SelectField value={status} onChange={(event) => setStatus(event.target.value as Foreshadowing["status"])}>
      {Object.entries(copy.threadStatus).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </SelectField></label>
    <RangeFields {...{ project, start, end, setStart, setEnd }} />
    {(!thread || saved) && <label>{thread ? copy.mentionExcerpt : copy.plantedExcerpt}
      <textarea value={excerpt} required={!thread} onChange={(event) => setExcerpt(event.target.value)} />
    </label>}
    {status === "resolved" && (saved || !thread?.payoff) && <label>{copy.payoffExcerpt}
      <textarea value={payoffExcerpt} required={!thread?.payoff} onChange={(event) => setPayoffExcerpt(event.target.value)} />
    </label>}
    <div className="memory-actions">
      <button disabled={action.busy || !title.trim()}>{copy.save}</button>
      <button type="button" disabled={action.busy} onClick={onClose}>{copy.cancel}</button>
    </div>
    {(validation || action.error) && <p role="alert">{validation || copy.threadError}</p>}
  </form>;
}

export function ForeshadowingSection({ project, saved, onOpen }: { project: NovelProject; saved?: SavedChapter; onOpen: OpenEvidence }) {
  const [status, setStatus] = useState<Foreshadowing["status"] | "">("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const range = chapterRange(project, start, end);
  const threads = range === null ? [] : listForeshadowing(project, { status: status || undefined, range });
  const chapterName = (id: number) => copy.chapter(id, project.chapters.find((chapter) => chapter.id === id)?.title ?? "");
  const close = () => setEditing(null);

  return <details className="change-section handoff-section">
    <summary className="section-title">{copy.foreshadowing}</summary>
    <label>{copy.status}<SelectField value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
      <option value="">{copy.all}</option>
      {Object.entries(copy.threadStatus).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </SelectField></label>
    <RangeFields {...{ project, start, end, setStart, setEnd }} />
    {range === null ? <p role="status">{copy.invalidRange}</p> : threads.length === 0 && <p>{copy.noThreads}</p>}
    {editing === "new" ? <ThreadForm project={project} saved={saved} onClose={close} /> :
      <div className="memory-actions"><button disabled={!saved} onClick={() => setEditing("new")}>{copy.addThread}</button></div>}
    {!saved && <p>{copy.saveForThread}</p>}
    {threads.map((thread) => <article className="memory-card" key={thread.id}>
      <div className="memory-card-head"><span>{copy.threadStatus[thread.status]}</span><b>{thread.title}</b></div>
      {thread.expected && <p>{copy.expected} · {chapterName(thread.expected.startChapterId)} — {chapterName(thread.expected.endChapterId)}</p>}
      <EvidenceLink evidence={thread.planted} label={copy.planted} onOpen={onOpen} />
      <EvidenceLink evidence={thread.latestMention} label={copy.latestMention} onOpen={onOpen} />
      {thread.payoff && <EvidenceLink evidence={thread.payoff} label={copy.payoff} onOpen={onOpen} />}
      {editing === thread.id ? <ThreadForm {...{ project, thread, saved }} onClose={close} /> :
        <div className="memory-actions"><button onClick={() => setEditing(thread.id)}>{copy.edit}</button></div>}
    </article>)}
  </details>;
}

function ImpactFinder({ project, chapterId, config, triggers, onOpen, onResults, onClose }: {
  project: NovelProject;
  chapterId: number;
  config: ModelConfig;
  triggers: ImpactTrigger[];
  onOpen: OpenEvidence;
  onResults: (items: RevisionImpact[]) => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const trigger = triggers[index];
  const [subject, setSubject] = useState(trigger?.subject ?? "");
  const [detail, setDetail] = useState(trigger?.detail ?? "");
  const [result, setResult] = useState<{ count: number; failed: number[] }>();
  const action = useHandoffAction();
  const hasModel = Boolean(config.apiKey.trim());
  const needsKeyword = !hasModel && !trigger?.before && !subject.trim();
  return <form className="handoff-form" onSubmit={(event) => {
    event.preventDefault();
    if (!trigger) return;
    setResult(undefined);
    onResults([]);
    void action.run(async () => {
      const { impacts, failedChapterIds } = await previewRevisionImpact(project, chapterId, {
        ...trigger, subject: subject.trim(), detail: detail.trim(),
      }, config);
      setResult({ count: impacts.length, failed: failedChapterIds });
      onResults(impacts);
    });
  }}>
    {triggers.length > 1 && <label>{copy.chooseChange}
      <SelectField value={index} disabled={action.busy} onChange={(event) => {
        const next = Number(event.target.value);
        setIndex(next);
        setSubject(triggers[next].subject);
        setDetail(triggers[next].detail);
        setResult(undefined);
        onResults([]);
      }}>
        {triggers.map(({ before, after }, i) => <option key={i} value={i}>{(after ?? before)?.excerpt.slice(0, 60)}</option>)}
      </SelectField>
    </label>}
    {trigger ? <>
      <EvidencePair {...trigger} onOpen={onOpen} />
      <label>{copy.impactSubject}<input autoFocus value={subject} disabled={action.busy} onChange={(event) => setSubject(event.target.value)} /></label>
      <label>{copy.impactDetail}<textarea value={detail} disabled={action.busy} onChange={(event) => setDetail(event.target.value)} /></label>
      {!hasModel && <p>{needsKeyword ? copy.impactKeywordRequired : copy.impactNoModel}</p>}
    </> : <p role="status">{copy.impactUnchanged}</p>}
    <div className="memory-actions">
      {trigger && <button disabled={action.busy || needsKeyword}>{copy.impact}</button>}
      <button type="button" disabled={action.busy} onClick={onClose}>{copy.close}</button>
    </div>
    {action.busy && <p role="status">{copy.impactRunning}</p>}
    {action.error && <p role="alert">{copy.impactError}</p>}
    {result && <div role="status">
      {result.count === 0 && <p>{copy.impactEmpty}</p>}
      {result.failed.length > 0 && <p>{copy.impactFallback(result.failed)}</p>}
    </div>}
  </form>;
}

function ImpactCard({ impact, projectId, taskStatus, onOpen }: {
  impact: RevisionImpact;
  projectId: string;
  taskStatus?: "open" | "completed";
  onOpen: OpenEvidence;
}) {
  const action = useHandoffAction();
  return <article className="memory-card">
    <b>{impact.trigger.subject || copy.textDiff}</b>
    <p>{impact.trigger.detail}</p>
    <EvidencePair {...impact.trigger} onOpen={onOpen} />
    <EvidenceLink evidence={impact.evidence} onOpen={onOpen} />
    <p>{impact.source === "model" ? copy.modelImpact : copy.localImpact} · {impact.detail || copy.localMatch}</p>
    {taskStatus && <p>{taskStatus === "open" ? copy.taskOpen : copy.taskCompleted}</p>}
    <div className="memory-actions">
      <button disabled={action.busy} onClick={() => void action.run(() =>
        updateRevisionTask(projectId, impact.id, taskStatus === "open" ? "completed" : "open"))}>
        {taskStatus === "open" ? copy.completeTask : taskStatus === "completed" ? copy.reconnectTask : copy.addTask}
      </button>
      {!taskStatus && <button disabled={action.busy} onClick={() => void action.run(() => markImpactIntentional(projectId, impact.id))}>{copy.intentional}</button>}
    </div>
    {action.error && <p role="alert">{copy.revisionError}</p>}
  </article>;
}

export function HandoffSections({ project, chapterId, config, comparison, onOpen }: {
  project: NovelProject;
  chapterId: number;
  config: ModelConfig;
  comparison?: HistoryComparison;
  onOpen: OpenEvidence;
}) {
  const [request, setRequest] = useState<{ triggers: ImpactTrigger[] }>(() => ({
    triggers: comparison ? diffSavedText(comparison.before, comparison.after).map((change) =>
      ({ ...change, subject: "", detail: "" })) : [],
  }));
  const [sequence, setSequence] = useState(0);
  const activeRequest = useRef(0);
  const [finderOpen, setFinderOpen] = useState(Boolean(comparison));
  const [resultIds, setResultIds] = useState<string[]>();
  const work = readRevisionWork(project.id);
  const decidedIds = new Set(work.decisions.map(({ id }) => id));
  const taskIds = new Set(work.tasks.map(({ impact }) => impact.id));
  const impacts = work.impacts.filter((impact) => !decidedIds.has(impact.id) &&
    !taskIds.has(impact.id) && (!resultIds || resultIds.includes(impact.id)));
  const closeFinder = () => { setFinderOpen(false); setResultIds(undefined); };

  return <>
    <SaveInbox projectId={project.id} chapterId={chapterId} hasModel={Boolean(config.apiKey.trim())} onOpen={onOpen}
      onImpact={(trigger) => {
        setRequest({ triggers: [trigger] });
        activeRequest.current += 1;
        setSequence(activeRequest.current);
        setResultIds(undefined);
        setFinderOpen(true);
      }} />
    <details className="change-section handoff-section" key={sequence} open={finderOpen || undefined}>
      <summary className="section-title">{copy.impactTitle}</summary>
      {finderOpen && <ImpactFinder {...{ project, chapterId, config, onOpen }} triggers={request.triggers}
        onResults={(items) => {
          if (activeRequest.current === sequence) setResultIds(items.map(({ id }) => id));
        }} onClose={closeFinder} />}
      <p>{copy.manualRevision}</p>
      {project.chapters.map((chapter) => {
        const matches = impacts.filter(({ evidence }) => evidence.chapterId === chapter.id);
        return matches.length > 0 && <section key={chapter.id}>
          <h4>{copy.chapter(chapter.id, chapter.title)}</h4>
          {matches.map((impact) => <ImpactCard key={impact.id} {...{ impact, onOpen }} projectId={project.id} />)}
        </section>;
      })}
      {work.tasks.length > 0 && <section><h4>{copy.tasks}</h4>
        {work.tasks.map(({ impact, status }) => <ImpactCard key={impact.id} {...{ impact, onOpen }} taskStatus={status} projectId={project.id} />)}
      </section>}
      {work.decisions.length > 0 && <section><h4>{copy.decisions}</h4>
        {work.decisions.map((decision) => <article className="memory-card" key={decision.id}>
          <b>{decision.subject || copy.textDiff}</b><p>{decision.detail}</p>
          {decision.evidence.map((evidence, index) => <EvidenceLink key={index} {...{ evidence, onOpen }} />)}
        </article>)}
      </section>}
    </details>
  </>;
}
