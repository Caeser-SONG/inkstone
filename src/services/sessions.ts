import type { ActiveWritingSession, WritingSession } from "../types/story";
import { countChars } from "./versionService";
import { readProjectEntry, writeProjectEntry } from "./storage";
import { weekBaseFor } from "./workbenchData";

export type WorkActiveSession = ActiveWritingSession & {
  baseline: number[];
  earned: number;
  bookId: string;
  dayKey: string;
};

export function localDayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function ensureActiveSession(
  projectId: string,
  chapterIds: number[],
  drafts: Record<number, string>,
): WorkActiveSession {
  const existing = readProjectEntry<ActiveWritingSession | null>(
    projectId,
    "active-writing-session",
    null,
  );
  const today = localDayKey();
  const counts = chapterIds.map((id) => countChars(drafts[id] ?? ""));
  if (
    existing &&
    existing.status === "running" &&
    existing.dayKey === today &&
    existing.bookId === projectId &&
    Array.isArray(existing.baseline) &&
    existing.baseline.length === chapterIds.length
  ) {
    return {
      ...existing,
      baseline: existing.baseline,
      earned: Number(existing.earned) || 0,
      bookId: projectId,
      dayKey: today,
    };
  }
  const sameDay = existing?.dayKey === today && existing?.bookId === projectId;
  const session: WorkActiveSession = {
    id: `session-${Date.now()}`,
    chapterId: chapterIds[0] ?? 1,
    startedAt: new Date().toISOString(),
    startWordCount: 0,
    accruedSeconds: 0,
    resumedAt: new Date().toISOString(),
    status: "running",
    baseline: counts,
    earned: sameDay ? Number(existing?.earned) || 0 : 0,
    bookId: projectId,
    dayKey: today,
  };
  persistActiveSession(projectId, session);
  return session;
}

export function persistActiveSession(projectId: string, session: WorkActiveSession) {
  writeProjectEntry(projectId, "active-writing-session", session);
}

export function readSessionHistory(projectId: string): WritingSession[] {
  return readProjectEntry<WritingSession[]>(projectId, "writing-sessions", []);
}

export function writeSessionHistory(projectId: string, sessions: WritingSession[]) {
  writeProjectEntry(projectId, "writing-sessions", sessions.slice(0, 60));
}

export function elapsedSeconds(session: Pick<WorkActiveSession, "startedAt">, now = Date.now()) {
  const started = Date.parse(session.startedAt);
  if (!Number.isFinite(started)) return 0;
  return Math.max(0, Math.floor((now - started) / 1000));
}

export function currentSessionNet(
  session: Pick<WorkActiveSession, "baseline">,
  chapterIds: number[],
  drafts: Record<number, string>,
) {
  let net = 0;
  chapterIds.forEach((id, index) => {
    const base = session.baseline[index];
    const current = countChars(drafts[id] ?? "");
    net += current - (Number.isFinite(base) ? base : current);
  });
  return net;
}

export function todayWordCount(
  projectId: string,
  session: Pick<WorkActiveSession, "baseline" | "earned">,
  chapterIds: number[],
  drafts: Record<number, string>,
) {
  const base = weekBaseFor(projectId);
  return Math.max(0, base.today + (session.earned || 0) + currentSessionNet(session, chapterIds, drafts));
}

export function formatClock(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s).padStart(2, "0")}`;
}

export function formatDuration(totalSeconds: number) {
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export function recordCurrentSession(
  projectId: string,
  session: WorkActiveSession,
  chapterId: number,
  chapterIds: number[],
  drafts: Record<number, string>,
  now = Date.now(),
) {
  const elapsed = Math.max(1, elapsedSeconds(session, now));
  const net = currentSessionNet(session, chapterIds, drafts);
  const endedAt = new Date(now).toISOString();
  const currentWords = countChars(drafts[chapterId] ?? "");
  const record: WritingSession = {
    id: `session-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    chapterId,
    startedAt: new Date(now - elapsed * 1000).toISOString(),
    endedAt,
    startWordCount: Math.max(0, currentWords - net),
    endWordCount: currentWords,
    activeSeconds: elapsed,
    delta: net,
  };
  const history = [record, ...readSessionHistory(projectId)].slice(0, 60);
  writeSessionHistory(projectId, history);
  const next: WorkActiveSession = {
    ...session,
    startedAt: endedAt,
    resumedAt: endedAt,
    status: "running",
    baseline: chapterIds.map((id) => countChars(drafts[id] ?? "")),
    earned: (session.earned || 0) + net,
    dayKey: localDayKey(new Date(now)),
  };
  persistActiveSession(projectId, next);
  return { record, session: next, elapsed, net, history };
}

export function weekSeries(projectId: string, todayWords: number, now = new Date()) {
  const base = weekBaseFor(projectId);
  const days = base.days.slice(0, 6);
  const seedHasBase = base.days.some((value) => value !== 0) || base.today !== 0;
  if (!seedHasBase) {
    for (const record of readSessionHistory(projectId)) {
      const date = new Date(record.endedAt);
      if (Number.isNaN(date.getTime())) continue;
      const a = new Date(date.getFullYear(), date.getMonth(), date.getDate());
      const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const offset = Math.round((b.getTime() - a.getTime()) / 86400000);
      if (offset >= 1 && offset <= 6) {
        const index = 6 - offset;
        days[index] = Math.max(0, (days[index] || 0) + (record.delta ?? record.endWordCount - record.startWordCount));
      }
    }
  }
  const weekday = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const values = [...days, todayWords];
  return values.map((value, index) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (6 - index));
    return {
      value,
      today: index === 6,
      label: index === 6 ? "今天" : weekday[day.getDay()],
      ariaLabel: `${index === 6 ? "今天" : weekday[day.getDay()]} ${new Intl.NumberFormat("zh-CN").format(value)} 字`,
    };
  });
}
