import type { InboxChange, SaveReport, VersionEvidence } from "../../types/serialHandoff";
import { WhiteIcon } from "./WhiteIcons";

const kindLabels: Record<InboxChange["kind"], string> = {
  "fact-added": "新增事实",
  "state-changed": "状态变化",
  "foreshadowing-advanced": "伏笔推进",
  "foreshadowing-resolved": "伏笔回收",
  conflict: "冲突提醒",
  inference: "推断待核",
};

const statusLabels: Record<InboxChange["status"], string> = {
  pending: "待确认",
  confirmed: "已确认",
  ignored: "已忽略",
  intentional: "作者有意",
};

export type ChangePanelProps = {
  open: boolean;
  report: SaveReport | null;
  chapterLabel: string;
  confirmedCount: number;
  onClose: () => void;
  onReturnToText: (evidence: VersionEvidence) => void;
  onResolve: (reportId: string, changeId: string, action: "confirm" | "ignore") => void;
};

export function ChangePanel({
  open,
  report,
  chapterLabel,
  confirmedCount,
  onClose,
  onReturnToText,
  onResolve,
}: ChangePanelProps) {
  if (!open) return null;
  const changes = report?.changes ?? [];
  const pending = changes.filter((change) => change.status === "pending").length;
  const confirmed = changes.filter((change) => change.status === "confirmed").length;
  const ignored = changes.filter((change) => change.status === "ignored").length;

  return (
    <aside className="change-panel glass" role="region" aria-label="本章变化待确认">
      <header className="change-head">
        <div>
          <h2>本章变化待确认</h2>
          <p>
            {chapterLabel}
            {report
              ? ` · ${new Date(report.savedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} 保存`
              : ""}
          </p>
        </div>
        <button className="round close-btn" onClick={onClose} aria-label="关闭变化待确认" title="关闭">
          <WhiteIcon name="close" size={15} />
        </button>
      </header>

      <div className="change-counts" aria-label="变化计数">
        <span className="count-chip pending">待确认 {pending}</span>
        <span className="count-chip confirmed">已确认 {confirmed}</span>
        <span className="count-chip ignored">已忽略 {ignored}</span>
      </div>

      <div className="change-list">
        {!report ? (
          <p className="change-empty">保存本章后，这里会列出待确认的本章变化。</p>
        ) : report.analysis === "pending" ? (
          <p className="change-empty">正在提取本章变化…</p>
        ) : report.analysis === "failed" ? (
          <p className="change-empty">变化提取失败，本次正文已保存。可再次保存重试。</p>
        ) : changes.length === 0 ? (
          <p className="change-empty">本章暂无变化待确认。</p>
        ) : (
          changes.map((change) => {
            const evidence = change.after ?? change.before;
            return (
              <article className={`change-card status-${change.status}`} key={change.id}>
                <div className="change-card-head">
                  <span className="change-kind">{kindLabels[change.kind]}</span>
                  <span className={`change-status ${change.status}`}>{statusLabels[change.status]}</span>
                </div>
                <b>{change.subject}</b>
                <p>{change.detail}</p>
                {evidence && (
                  <blockquote>
                    {change.after ? "原文" : "原句"}：「{evidence.excerpt.slice(0, 90)}
                    {evidence.excerpt.length > 90 ? "…" : ""}」
                  </blockquote>
                )}
                <div className="change-actions">
                  {evidence && (
                    <button className="link-action" onClick={() => onReturnToText(evidence)}>
                      回到原文
                    </button>
                  )}
                  {change.status === "pending" && report.analysis === "complete" && (
                    <>
                      <button
                        className="confirm-action"
                        onClick={() => onResolve(report.id, change.id, "confirm")}
                      >
                        确认
                      </button>
                      <button
                        className="ignore-action"
                        onClick={() => onResolve(report.id, change.id, "ignore")}
                      >
                        忽略
                      </button>
                    </>
                  )}
                  {change.status === "confirmed" && <span className="resolved-note">已写入续写上下文</span>}
                  {change.status === "ignored" && <span className="resolved-note">不进入 AI 上下文</span>}
                </div>
              </article>
            );
          })
        )}
      </div>

      <footer className="change-foot">
        <p>
          只有「已确认」的变化会写入已确认故事记忆，并随下一章续写进入 AI 上下文。当前累计已确认{' '}
          {confirmedCount} 条。
        </p>
        {report?.extractor === "local-demo" && (
          <p className="extractor-note">未配置模型：当前使用本地确定性示例提取（真实差异推导，非 AI 调用）。</p>
        )}
        {report?.extractor === "model" && <p className="extractor-note">已由已配置模型从保存差异中提取。</p>}
        {report?.extractor === "custom" && <p className="extractor-note">由注入的提取入口生成。</p>}
      </footer>
    </aside>
  );
}
