import { CaretDown, Check, CheckCircle, EyeSlash, LinkSimple, Sparkle, WarningCircle } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { handoffCopy as copy } from "../copy/serialHandoff";
import { EvidenceLink } from "./HandoffEvidence";
import { factKey } from "../services/storyFacts";
import { fallbackAnalysis } from "../services/storyAgent";
import type { ChapterGuide, StoryAnalysis, StoryEvidence, StoryMemory, StoryMemoryStatus } from "../types/story";

const memoryKindLabel = { character: "人物", relationship: "关系", setting: "设定", timeline: "时间线", foreshadowing: "伏笔" };
const checkLabels = { blocker: "需处理", attention: "待确认", suggestion: "建议" };

export function InsightContent({ analysis, agentBusy, onRunAgent, guide, onGuideChange, chapterHandoff, handoffSections, confirmedFacts, foreshadowing, onMemoryStatusChange, onMemoryEdit, onDismissCheck, onOpenEvidence }: { analysis: StoryAnalysis | null; agentBusy: boolean; onRunAgent: () => void; guide: ChapterGuide; onGuideChange: (guide: ChapterGuide) => void; chapterHandoff?: ReactNode; handoffSections?: ReactNode; confirmedFacts: StoryMemory[]; foreshadowing?: ReactNode; onMemoryStatusChange: (memoryId: string, status: StoryMemoryStatus) => void; onMemoryEdit: (memoryId: string, title: string, detail: string) => void; onDismissCheck: (checkId: string) => void; onOpenEvidence: (evidence: StoryEvidence) => void }) {
  const display = analysis || fallbackAnalysis([]);
  const [guideOpen, setGuideOpen] = useState(false);
  const [editing, setEditing] = useState<{ id: string; title: string; detail: string } | null>(null);
  const versionedFacts = confirmedFacts.filter((fact) => fact.evidence.some((source) => "savedAt" in source));
  const factKeys = new Set(versionedFacts.map((fact) => factKey(fact.kind, fact.title)));
  const currentMemories = (display.memories || []).filter((memory) =>
    memory.status !== "ignored" && !factKeys.has(factKey(memory.kind, memory.title)));
  const checks = (display.checks || display.warnings.map((warning, index) => ({ id: `legacy-check-${index}`, severity: "attention" as const, title: "一致性待确认", detail: warning, evidence: [] }))).filter((check) => !display.dismissedCheckIds?.includes(check.id));
  const updateGuide = (key: "goal" | "conflict" | "hook", value: string) => onGuideChange({ ...guide, [key]: value });
  return <div className="insight-content">
    <section className={`chapter-console ${guideOpen ? "open" : ""}`}>
      <button className="chapter-console-trigger" onClick={() => setGuideOpen((value) => !value)} aria-expanded={guideOpen}><span><Sparkle size={15} weight="fill" />本章驾驶舱</span><CaretDown size={15} /></button>
      {guideOpen && <div className="chapter-console-body">
        <label>本章目标<textarea value={guide.goal} onChange={(event) => updateGuide("goal", event.target.value)} placeholder="这一章要让读者知道什么？" /></label>
        <label>核心冲突<textarea value={guide.conflict} onChange={(event) => updateGuide("conflict", event.target.value)} placeholder="谁想得到什么，阻力是什么？" /></label>
        <label>章末钩子<textarea value={guide.hook} onChange={(event) => updateGuide("hook", event.target.value)} placeholder="留给读者的下一页理由" /></label>
        {chapterHandoff}
      </div>}
    </section>
    {handoffSections}
    {foreshadowing}
    <details className="insight-library">
      <summary className="section-title">
        <span>故事资料</span><CaretDown size={15} aria-hidden="true" />
      </summary>
      <div className="insight-library-content">
        <section className="summary-card"><div className="section-title"><Sparkle size={16} weight="fill" />故事摘要 <button onClick={onRunAgent} disabled={agentBusy}>{agentBusy ? "正在整理" : "立即整理"}</button></div><p>{display.summary}</p><small>{analysis ? `上次更新：${new Date(display.updatedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : "保存章节后自动更新"}</small></section>
        {display.decisions?.length ? <section className="decision-section"><div className="section-title">已采纳的创作决定 <span className="memory-count">{display.decisions.length}</span></div>{display.decisions.slice(0, 3).map((decision) => <article className="decision-item" key={decision.id}><b>{decision.title}</b><p>{decision.detail}</p></article>)}</section> : null}
        {display.beats.length > 0 && <section className="beat-section"><div className="section-title">故事线</div>{display.beats.map((beat, index) => <div className={`beat-item ${beat.status === "done" ? "active" : ""}`} key={`${beat.title}-${index}`}><span>{String(index + 1).padStart(2, "0")}</span><div><b>{beat.title}</b><p>{beat.detail}</p></div></div>)}</section>}
        <section className="check-section"><div className="section-title">一致性检查 <span className={`check-ok ${checks.length ? "has-warning" : ""}`}><Check size={13} weight="bold" />{checks.length ? `${checks.length} 项待确认` : "通过"}</span></div>{checks.length ? checks.map((check) => <article className={`check-item ${check.severity}`} key={check.id}><div><WarningCircle size={16} weight="fill" /><b>{checkLabels[check.severity]} · {check.title}</b></div><p>{check.detail}</p>{check.evidence[0] && <button className="evidence-link" onClick={() => onOpenEvidence(check.evidence[0])}><LinkSimple size={12} />第{check.evidence[0].chapterId}章 · 查看原文</button>}<button className="intentional-change" onClick={() => onDismissCheck(check.id)}>这是有意改动</button></article>) : <p><CheckCircle size={16} weight="fill" />未发现需要确认的设定冲突</p>}</section>
        <section className="tags-section"><div className="section-title">故事记忆 <span className="memory-count">{currentMemories.length + versionedFacts.length}</span></div>
        {versionedFacts.map((fact) => <article className="memory-card" key={fact.id}>
          <div className="memory-card-head"><span>{memoryKindLabel[fact.kind]}</span><b>{fact.title}</b><em>{copy.changeStatus.confirmed}</em></div>
          <p>{fact.detail}</p>
          {fact.evidence.map((evidence, index) => <EvidenceLink key={index} evidence={evidence} onOpen={onOpenEvidence} />)}
        </article>)}
        {currentMemories.length ? currentMemories.map((memory) => <MemoryCard key={memory.id} memory={memory} editing={editing?.id === memory.id ? editing : null} onEdit={() => setEditing({ id: memory.id, title: memory.title, detail: memory.detail })} onChange={(key, value) => setEditing((current) => current ? { ...current, [key]: value } : current)} onCancel={() => setEditing(null)} onSave={() => { if (!editing) return; onMemoryEdit(memory.id, editing.title, editing.detail); setEditing(null); }} onMemoryStatusChange={onMemoryStatusChange} onOpenEvidence={onOpenEvidence} />) : !versionedFacts.length && <p className="empty-agent-state">保存正文后，Agent 会提取可确认的人物、关系、设定与伏笔。</p>}</section>
      </div>
    </details>
  </div>;
}

function MemoryCard({ memory, editing, onEdit, onChange, onCancel, onSave, onMemoryStatusChange, onOpenEvidence }: { memory: StoryMemory; editing: { id: string; title: string; detail: string } | null; onEdit: () => void; onChange: (key: "title" | "detail", value: string) => void; onCancel: () => void; onSave: () => void; onMemoryStatusChange: (memoryId: string, status: StoryMemoryStatus) => void; onOpenEvidence: (evidence: StoryEvidence) => void }) {
  return <article className="memory-card"><div className="memory-card-head"><span>{memoryKindLabel[memory.kind]}</span>{editing ? <input aria-label="记忆标题" value={editing.title} onChange={(event) => onChange("title", event.target.value)} /> : <b>{memory.title}</b>}{memory.status === "confirmed" && <em>已确认</em>}</div>{editing ? <textarea aria-label="记忆内容" value={editing.detail} onChange={(event) => onChange("detail", event.target.value)} /> : <p>{memory.detail}</p>}{memory.evidence[0] ? <button className="evidence-link" onClick={() => onOpenEvidence(memory.evidence[0])}><LinkSimple size={12} />第{memory.evidence[0].chapterId}章 · 查看原文</button> : <small>未找到可验证的原文证据</small>}{editing ? <div className="memory-actions"><button onClick={onSave} disabled={!editing.title.trim() || !editing.detail.trim()}><Check size={13} weight="bold" />保存设定</button><button onClick={onCancel}>取消</button></div> : <div className="memory-actions">{memory.status === "pending" && <><button onClick={() => onMemoryStatusChange(memory.id, "confirmed")}><Check size={13} weight="bold" />确认</button><button onClick={() => onMemoryStatusChange(memory.id, "ignored")}><EyeSlash size={13} />忽略</button></>}<button className="memory-edit" onClick={onEdit}>修改</button></div>}</article>;
}
