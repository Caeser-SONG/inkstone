import { useEffect, useMemo, useState } from "react";
import type { NovelProject, WritingSession } from "../../types/story";
import {
  currentSessionNet,
  elapsedSeconds,
  formatClock,
  formatDuration,
  readSessionHistory,
  recordCurrentSession,
  todayWordCount,
  weekSeries,
  type WorkActiveSession,
} from "../../services/sessions";
import { formatWhen } from "../../services/versionService";
import { ModalDialog } from "./ModalDialog";
import { WhiteIcon } from "./WhiteIcons";

type Props = {
  project: NovelProject;
  activeChapterId: number;
  drafts: Record<number, string>;
  session: WorkActiveSession;
  onSessionChanged: (session: WorkActiveSession, history: WritingSession[]) => void;
  onClose: () => void;
};

const fmt = (value: number) => new Intl.NumberFormat("zh-CN").format(value);
const signed = (value: number) => `${value >= 0 ? "+" : "−"}${fmt(Math.abs(value))}`;

export function SessionsModal({
  project,
  activeChapterId,
  drafts,
  session,
  onSessionChanged,
  onClose,
}: Props) {
  const [now, setNow] = useState(() => Date.now());
  const [history, setHistory] = useState<WritingSession[]>(() => readSessionHistory(project.id));
  const [flash, setFlash] = useState("");

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const chapterIds = useMemo(() => project.chapters.map((chapter) => chapter.id), [project.chapters]);
  const elapsed = elapsedSeconds(session, now);
  const net = currentSessionNet(session, chapterIds, drafts);
  const today = todayWordCount(project.id, session, chapterIds, drafts);
  const series = useMemo(
    () => weekSeries(project.id, today, new Date(now)),
    [project.id, today, now],
  );
  const maxValue = Math.max(...series.map((item) => item.value), 1);
  const activeIndex = project.chapters.findIndex((chapter) => chapter.id === activeChapterId);
  const activeChapter = project.chapters[activeIndex] || project.chapters[0];

  const handleRecord = () => {
    const result = recordCurrentSession(
      project.id,
      session,
      activeChapterId,
      chapterIds,
      drafts,
      Date.now(),
    );
    setHistory(result.history);
    setFlash(`已记录本次会话：${signed(result.net)} 字 · ${formatDuration(result.elapsed)}。`);
    onSessionChanged(result.session, result.history);
    window.setTimeout(() => {
      document.querySelector<HTMLButtonElement>('[data-ux="session-record"]')?.focus({ preventScroll: true });
    }, 0);
  };

  return (
    <ModalDialog
      open
      mode="sessions"
      className="modal mode-sessions"
      labelledBy="modal-title"
      initialFocus=".modal-head .round"
      onClose={onClose}
    >
      <div className="modal-head">
        <div>
          <span className="eyebrow">工作台 · 统计</span>
          <h2 id="modal-title">码字会话</h2>
        </div>
        <button className="round" type="button" onClick={onClose} aria-label="关闭">
          <WhiteIcon name="close" size={14} />
        </button>
      </div>
      <div className="modal-body">
        <div className="stats-grid">
          <div className="stat">
            <span className="stat-label">本次会话</span>
            <strong id="session-live" className="accent">
              {formatClock(elapsed)}
            </strong>
            <small>
              第 {Math.max(0, activeIndex) + 1} 章 · {activeChapter?.title ?? ""}
            </small>
          </div>
          <div className="stat">
            <span className="stat-label">本次字数</span>
            <strong id="session-net">{signed(net)}</strong>
            <small>本次打开后净增字数</small>
          </div>
          <div className="stat">
            <span className="stat-label">今日字数</span>
            <strong id="session-today">{fmt(today)}</strong>
            <small>今天 · 含本次会话</small>
          </div>
        </div>

        <div className="chart-block">
          <div className="form-label">
            最近 7 天 <span className="muted">每日新增字数</span>
          </div>
          <div className="bars" role="group" aria-label="最近 7 天每日新增字数">
            {series.map((item, index) => {
              const height = item.value > 0 ? Math.max(4, Math.round((item.value / maxValue) * 92)) : 2;
              return (
                <button
                  className={`bar-col ${item.today ? "today" : ""}`}
                  type="button"
                  key={index}
                  aria-label={item.ariaLabel}
                  data-ux="bar"
                >
                  <span className="bar-val">{item.value ? fmt(item.value) : "0"}</span>
                  <span className="bar" style={{ height: `${height}px` }} />
                  <span className="bar-label">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="session-head">
          <div className="form-label" style={{ margin: 0 }}>
            会话记录
          </div>
          <button className="btn-soft btn-sm" type="button" data-ux="session-record" onClick={handleRecord}>
            结束并记录本次会话
          </button>
        </div>
        {flash && (
          <p className="feedback ok" role="status">
            {flash}
          </p>
        )}
        <div className="session-list">
          <div className="session-row current">
            <span className="session-tag">进行中</span>
            <span className="session-main">
              <strong>
                第 {Math.max(0, activeIndex) + 1} 章 · {activeChapter?.title ?? ""}
              </strong>
              <small>本次会话 · 打开页面起连续计时</small>
            </span>
            <span className="session-figs">
              <span id="session-row-time">{formatClock(elapsed)}</span>
              <b id="session-row-net">{signed(net)} 字</b>
            </span>
          </div>
          {history.length ? (
            history.map((item) => {
              const chapterIndex = project.chapters.findIndex((chapter) => chapter.id === item.chapterId);
              const resolvedIndex = chapterIndex >= 0 ? chapterIndex : Math.max(0, item.chapterId - 1);
              const chapter = project.chapters[resolvedIndex];
              const delta = item.delta ?? item.endWordCount - item.startWordCount;
              return (
                <div className="session-row" key={item.id}>
                  <span className="session-main">
                    <strong>
                      第 {resolvedIndex + 1} 章 · {chapter?.title ?? ""}
                    </strong>
                    <small>{formatWhen(item.endedAt)}</small>
                  </span>
                  <span className="session-figs">
                    <span>{formatDuration(item.activeSeconds)}</span>
                    <b>{signed(delta)} 字</b>
                  </span>
                </div>
              );
            })
          ) : (
            <p className="drawer-empty">还没有会话记录。点击「结束并记录本次会话」后，会保留在这里。</p>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
