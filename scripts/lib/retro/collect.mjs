import fs from 'node:fs';
import path from 'node:path';
import { userQuestionText } from '../transcript.mjs';
import { summaryPath } from '../store.mjs';
import { parseDoc } from '../frontmatter.mjs';
import { sectionLines } from '../summary.mjs';
import { isoWeek, weekKey, weekRange, ymd } from './period.mjs';

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
const pad = n => String(n).padStart(2, '0');
const dayLabel = date => `${pad(date.getMonth() + 1)}-${pad(date.getDate())}(${WEEKDAY[date.getDay()]})`;
const md = date => `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);

export const wikiLink = sessionId => `[[summary_${sessionId.slice(0, 8)}]]`;
export const sessionTitle = s => s.customTitle || s.aiTitle || s.title || '제목 없음';
export const projectName = s => path.basename(s.projectDir || '');

/** Claude Code 대화 기록에서 사용자 질문 시각. 원본이 없거나 읽을 수 없으면 null. */
export function questionTimes(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (!o.timestamp || !userQuestionText(o)) continue;
    const t = new Date(o.timestamp);
    if (!Number.isNaN(t.getTime())) out.push(t);
  }
  return out;
}

const inPeriod = (t, p) => t >= p.start && t < p.end;

/**
 * 기간 안에 활동이 있었던 세션. times는 기간 안 질문 시각(원본이 없으면 null).
 * 원본이 없는 세션은 시작~마지막활동이 기간과 겹치면 넣는다.
 * @returns {{state:object, times:Date[]|null}[]}
 */
export function selectSessions(states, period) {
  const out = [];
  for (const state of states) {
    const all = state.transcriptPath ? questionTimes(state.transcriptPath) : null;
    if (all) {
      const times = all.filter(t => inPeriod(t, period));
      if (times.length) out.push({ state, times });
      continue;
    }
    const from = new Date(state.startedAt);
    const to = new Date(state.lastActivity || state.startedAt);
    if (from < period.end && to >= period.start) out.push({ state, times: null });
  }
  return out;
}

function top(counts, label) {
  let best = null;
  for (const [k, n] of counts) if (n > 0 && (best === null || n > counts.get(best))) best = k;
  return best === null ? null : label(best);
}

function trendOf(times, period) {
  const days = Math.round((period.end - period.start) / 86_400_000);
  if (period.kind === 'week' || days <= 14) {
    const rows = [];
    for (let d = period.start; d < period.end; d = addDays(d, 1)) {
      const next = addDays(d, 1);
      rows.push({ label: dayLabel(d), questions: times.filter(t => t >= d && t < next).length });
    }
    return { trend: rows, byWeek: false };
  }
  const rows = [];
  for (let d = period.start; d < period.end;) {
    const w = isoWeek(d);
    const { end } = weekRange(w.year, w.week);
    const stop = end < period.end ? end : period.end;
    rows.push({ label: `W${weekKey(w).slice(-2)} (${md(d)} ~ ${md(addDays(stop, -1))})`, questions: times.filter(t => t >= d && t < stop).length });
    d = stop;
  }
  return { trend: rows, byWeek: true };
}

/** 회고 수치(LLM 없이 계산). */
export function computeStats(selected, period) {
  const times = selected.flatMap(e => e.times || []);
  const weekday = new Map(WEEKDAY.map((_, i) => [i, 0]));
  const hour = new Map(Array.from({ length: 24 }, (_, i) => [i, 0]));
  const day = new Map();
  for (const t of times) {
    weekday.set(t.getDay(), weekday.get(t.getDay()) + 1);
    hour.set(t.getHours(), hour.get(t.getHours()) + 1);
    day.set(ymd(t), (day.get(ymd(t)) || 0) + 1);
  }
  const projects = new Map();
  for (const e of selected) {
    const name = projectName(e.state);
    const p = projects.get(name) || { project: name, sessions: 0, questions: 0 };
    p.sessions++;
    p.questions += e.times?.length || 0;
    projects.set(name, p);
  }
  const { trend, byWeek } = trendOf(times, period);
  const topDays = byWeek
    ? [...day.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3)
      .map(([k, n]) => ({ label: dayLabel(new Date(`${k}T00:00:00`)), questions: n }))
    : [];
  return {
    sessions: selected.length,
    questions: times.length,
    missing: selected.filter(e => !e.times).length,
    topWeekday: top(weekday, i => `${WEEKDAY[i]}요일`),
    topHour: top(hour, h => `${pad(h)}시`),
    byProject: [...projects.values()].sort((a, b) => b.questions - a.questions || b.sessions - a.sessions || a.project.localeCompare(b.project)),
    trend,
    topDays,
  };
}

function summaryBody(state) {
  try {
    return parseDoc(fs.readFileSync(summaryPath(state), 'utf8')).body;
  } catch {
    return '';
  }
}

const items = (body, label) => sectionLines(body, label).filter(l => l.startsWith('- '));

const SOURCE = / \(source: (?:llm|manual)\)$/;

/**
 * 세션 요약 문서의 결정 사항·후속 작업 항목을 세션별 묶음으로 모은다.
 * 묶음 줄은 `프로젝트 · 세션 제목 [[링크]]`, 하위 줄은 항목의 첫 필드(출처 표기 제외).
 * @returns {{decisions:{head:string, lines:string[]}[], followUps:{head:string, lines:string[]}[]}}
 */
export function collectItems(selected, types) {
  const decisions = [];
  const followUps = [];
  for (const { state } of selected) {
    const body = summaryBody(state);
    const head = `${projectName(state)} · ${sessionTitle(state)} ${wikiLink(state.sessionId)}`;
    // 항목은 `필드 · 필드 · …`로 기록된다. 회고에는 첫 필드(결정 내용·작업)만 남긴다(대안·이유·우선순위는 세션 문서에).
    const group = def => (def ? items(body, def.label).map(l => l.slice(2).replace(SOURCE, '').split(' · ')[0].trim()).filter(Boolean) : []);
    const d = group(types.decision);
    const f = group(types['follow-up']);
    if (d.length) decisions.push({ head, lines: d });
    if (f.length) followUps.push({ head, lines: f });
  }
  return { decisions, followUps };
}

/** LLM에 넣을 세션 하나의 기록(제목·프로젝트·요약·모든 섹션 항목). maxChars를 넘으면 자른다. */
export function sessionDigest({ state, times }, types, maxChars) {
  const body = summaryBody(state);
  const last = (state.lastActivity || '').slice(0, 16).replace('T', ' ');
  const parts = [
    `### ${wikiLink(state.sessionId)} ${sessionTitle(state)} (${projectName(state)}, 질문 ${times ? times.length : '?'}개, 마지막활동 ${last})`,
    sectionLines(body, '요약').join('\n').trim(),
  ];
  for (const def of Object.values(types)) {
    const lines = items(body, def.label);
    if (lines.length) parts.push(`${def.label}:\n${lines.join('\n')}`);
  }
  const text = parts.filter(Boolean).join('\n');
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}
