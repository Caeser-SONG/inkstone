import type { VersionEvidence } from "../../types/serialHandoff";
import { WhiteIcon } from "./WhiteIcons";

export type HandoffEntry = {
  id: string;
  label: string;
  title: string;
  detail: string;
  evidence?: VersionEvidence;
};

export type HandoffPanelProps = {
  previousEnding?: VersionEvidence;
  previousChapterLabel: string;
  entries: HandoffEntry[];
  onJumpEnding: (evidence: VersionEvidence) => void;
  onJumpEntry: (evidence: VersionEvidence) => void;
  onDismiss: () => void;
  onContinue: () => void;
  busy: boolean;
  hasModel: boolean;
};

export function HandoffPanel({
  previousEnding,
  previousChapterLabel,
  entries,
  onJumpEnding,
  onJumpEntry,
  onDismiss,
  onContinue,
  busy,
  hasModel,
}: HandoffPanelProps) {
  return (
    <aside className="handoff-panel glass" role="region" aria-label="续写前情">
      <header className="handoff-head">
        <div>
          <span>续写前</span>
          <h2>上一章结尾与前情</h2>
        </div>
        <button className="round close-btn" onClick={onDismiss} aria-label="收起前情" title="收起">
          <WhiteIcon name="collapse" size={15} />
        </button>
      </header>

      {previousEnding ? (
        <section className="handoff-section">
          <div className="handoff-section-title">
            <span>{previousChapterLabel} · 结尾摘录</span>
            <button className="link-action" onClick={() => onJumpEnding(previousEnding)}>
              跳到上一章结尾
            </button>
          </div>
          <blockquote>{previousEnding.excerpt}</blockquote>
        </section>
      ) : (
        <p className="change-empty">这是第一章，还没有上一章结尾。</p>
      )}

      <section className="handoff-section">
        <div className="handoff-section-title">
          <span>前情（最多 3 条，可跳转原文）</span>
        </div>
        {entries.length ? (
          <ul className="handoff-list">
            {entries.slice(0, 3).map((entry) => (
              <li key={entry.id}>
                <div>
                  <small>{entry.label}</small>
                  <b>{entry.title}</b>
                  <p>{entry.detail}</p>
                </div>
                {entry.evidence && (
                  <button className="link-action" onClick={() => onJumpEntry(entry.evidence!)}>
                    跳到原文 ↗
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="change-empty">还没有可跳转的前情。确认上一章的变化后，会出现在这里。</p>
        )}
      </section>

      <footer className="handoff-foot">
        <button className="primary pill-action" onClick={onContinue} disabled={busy}>
          {busy ? "正在续写…" : "按已确认前情续写"}
        </button>
        {!hasModel && <span>需先在完整工作台配置模型与 API Key。</span>}
      </footer>
    </aside>
  );
}
