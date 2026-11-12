import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { questionTimes, selectSessions, computeStats, collectItems, sessionDigest } from '../scripts/lib/retro/collect.mjs';
import { resolvePeriod, weekSlices } from '../scripts/lib/retro/period.mjs';
import { newState } from '../scripts/lib/state.mjs';
import { DEFAULT_TYPES } from '../scripts/lib/config.mjs';
import { tmpDir, useDataDir, writeFile } from './helpers.mjs';

let dir;
beforeEach(() => {
  useDataDir();
  dir = tmpDir();
});

const iso = local => new Date(local).toISOString(); // 로컬 시각 → 대화 기록의 UTC 타임스탬프

function transcript(id, localTimes) {
  const file = path.join(dir, `${id}.jsonl`);
  const lines = [{ type: 'attachment', timestamp: iso(localTimes[0]) }];
  for (const t of localTimes) {
    lines.push({ type: 'user', timestamp: iso(t), message: { role: 'user', content: '질문' } });
    lines.push({ type: 'user', timestamp: iso(t), message: { role: 'user', content: [{ type: 'tool_result', content: 'x' }] } });
    lines.push({ type: 'user', isMeta: true, timestamp: iso(t), message: { role: 'user', content: '메타' } });
    lines.push({ type: 'assistant', timestamp: iso(t), message: { role: 'assistant', content: [{ type: 'text', text: '답' }] } });
  }
  fs.writeFileSync(file, lines.map(o => JSON.stringify(o)).join('\n') + '\n');
  return file;
}

function session(id, { project = 'p1', times, startedAt, lastActivity, body } = {}) {
  const projectDir = path.join(dir, 'store', project);
  const s = {
    ...newState({ sessionId: id, projectRoot: dir, projectDir, startedAt: startedAt || times?.[0]?.replace(' ', 'T') || '2026-11-01T00:00:00',
      transcriptPath: times ? transcript(id, times) : path.join(dir, 'gone.jsonl') }),
    folder: `in-progress/f_${id.slice(0, 8)}`,
    lastActivity: lastActivity || times?.at(-1)?.replace(' ', 'T'),
    title: `제목 ${id.slice(0, 4)}`,
  };
  writeFile(path.join(projectDir, s.folder, `summary_${id.slice(0, 8)}.md`), body || `---\nx: 1\n---\n\n# t\n\n## 요약\n\n${id} 요약\n\n## 결정 사항\n\n- ${id} 결정 · 다른 안 · 이유 (source: llm)\n\n## 후속 작업\n\n- ${id} 후속 (source: manual)\n\n## 룰 위반\n\n- [high] ${id} 위반 (source: llm)\n`);
  return s;
}

const NOV_W46 = resolvePeriod({ week: '2026-W46' });

test('questionTimes: 사용자 질문만(도구 결과·메타 제외), 원본 없으면 null', () => {
  const s = session('aaaaaaaa-1', { times: ['2026-11-10 08:30', '2026-11-11 09:00'] });
  assert.equal(questionTimes(s.transcriptPath).length, 2);
  assert.equal(questionTimes(path.join(dir, 'none.jsonl')), null);
});

test('selectSessions: 기간 안 질문이 있는 세션, 기간을 걸친 세션 포함, 기간 밖 질문은 세지 않음', () => {
  const spanning = session('aaaaaaaa-1', { times: ['2026-11-08 23:00', '2026-11-09 08:00', '2026-11-16 10:00'] });
  const outside = session('bbbbbbbb-1', { times: ['2026-11-02 10:00'] });
  const picked = selectSessions([spanning, outside], NOV_W46);
  assert.deepEqual(picked.map(p => p.state.sessionId), ['aaaaaaaa-1']);
  assert.equal(picked[0].times.length, 1);
});

test('selectSessions: 원본 없는 세션은 시작~마지막활동이 겹치면 포함(질문 수 모름)', () => {
  const gone = session('cccccccc-1', { startedAt: '2026-11-05T10:00:00', lastActivity: '2026-11-10T10:00:00' });
  const goneBefore = session('dddddddd-1', { startedAt: '2026-11-01T10:00:00', lastActivity: '2026-11-08T23:59:00' });
  const picked = selectSessions([gone, goneBefore], NOV_W46);
  assert.deepEqual(picked.map(p => p.state.sessionId), ['cccccccc-1']);
  assert.equal(picked[0].times, null);
});

test('computeStats: 세션·질문 수, 요일·시간대, 프로젝트별, 주간은 일별 추이', () => {
  const a = session('aaaaaaaa-1', { project: 'p1', times: ['2026-11-10 08:10', '2026-11-10 08:40', '2026-11-12 14:00'] });
  const b = session('bbbbbbbb-1', { project: 'p2', times: ['2026-11-10 08:20'] });
  const c = session('cccccccc-1', { project: 'p2', startedAt: '2026-11-09T10:00:00', lastActivity: '2026-11-10T10:00:00' });
  const st = computeStats(selectSessions([a, b, c], NOV_W46), NOV_W46, new Date('2027-01-01T00:00:00'));
  assert.equal(st.sessions, 3);
  assert.equal(st.questions, 4);
  assert.equal(st.missing, 1);
  assert.equal(st.topWeekday, '화요일');
  assert.equal(st.topHour, '08시');
  assert.deepEqual(st.byProject, [{ project: 'p1', sessions: 1, questions: 3 }, { project: 'p2', sessions: 2, questions: 1 }]);
  assert.equal(st.trend.length, 7);
  assert.deepEqual(st.trend[1], { label: '11-10(화)', questions: 3 });
  assert.deepEqual(st.topDays, []);
});

test('computeStats: 월간은 주별 추이(달 경계로 자름) + 질문 많은 날 상위 3일', () => {
  const nov = resolvePeriod({ month: '2026-11' });
  const a = session('aaaaaaaa-1', { times: ['2026-11-01 09:00', '2026-11-10 09:00', '2026-11-10 10:00', '2026-11-30 09:00'] });
  const st = computeStats(selectSessions([a], nov), nov, new Date('2027-01-01T00:00:00'));
  assert.deepEqual(st.trend.map(t => t.label), ['10월 5주차 (11-01 ~ 11-01)', '1주차 (11-02 ~ 11-08)', '2주차 (11-09 ~ 11-15)', '3주차 (11-16 ~ 11-22)', '4주차 (11-23 ~ 11-29)', '12월 1주차 (11-30 ~ 11-30)']);
  assert.equal(st.trend[2].questions, 2);
  assert.equal(st.trendUnit, 'week');
  assert.deepEqual(st.topDays[0], { label: '11-10(화)', questions: 2 });
  assert.equal(st.topDays.length, 3);
});

test('collectItems: 결정 사항·후속 작업을 세션(프로젝트 · 제목 링크) 묶음으로, 첫 필드만·출처 표기는 뺌', () => {
  const a = session('aaaaaaaa-1', { times: ['2026-11-10 08:10'] });
  const items = collectItems(selectSessions([a], NOV_W46), DEFAULT_TYPES);
  assert.deepEqual(items.decisions, [{ head: 'p1 · 제목 aaaa [[summary_aaaaaaaa]]', lines: ['aaaaaaaa-1 결정'] }]);
  assert.deepEqual(items.followUps, [{ head: 'p1 · 제목 aaaa [[summary_aaaaaaaa]]', lines: ['aaaaaaaa-1 후속'] }]);
});

test('sessionDigest: 위키링크·제목·프로젝트·요약·항목, 최대 길이로 자름', () => {
  const a = session('aaaaaaaa-1', { times: ['2026-11-10 08:10'] });
  const [entry] = selectSessions([a], NOV_W46);
  const text = sessionDigest(entry, DEFAULT_TYPES, 10_000);
  assert.match(text, /^### \[\[summary_aaaaaaaa\]\] 제목 aaaa \(p1/);
  assert.ok(text.includes('aaaaaaaa-1 요약'));
  assert.ok(text.includes('[high] aaaaaaaa-1 위반'));
  assert.ok(sessionDigest(entry, DEFAULT_TYPES, 50).length <= 51);
});

test('월간: 세션은 기간 안 마지막 질문이 있는 주차에 묶이고, 기록에 질문한 주차 이름이 붙음', () => {
  const nov = resolvePeriod({ month: '2026-11' });
  const slices = weekSlices(nov);
  const a = session('aaaaaaaa-1', { times: ['2026-11-03 09:00', '2026-11-10 09:00'] });
  const gone = session('bbbbbbbb-1', { startedAt: '2026-10-20T10:00:00', lastActivity: '2026-12-02T10:00:00' });
  const picked = selectSessions([a, gone], nov);
  const items = collectItems(picked, DEFAULT_TYPES, slices);
  assert.deepEqual(items.decisions.map(g => g.week), ['[[2026-11_2주차|2주차 (11-09 ~ 11-15)]]', '[[2026-12_1주차|12월 1주차 (11-30 ~ 11-30)]]']);
  assert.match(sessionDigest(picked[0], DEFAULT_TYPES, 10_000, slices), /주차 1주차·2주차\)/);
});

test('computeStats: 진행 중인 기간은 아직 오지 않은 날·주차를 추이에서 뺌', () => {
  const nov = resolvePeriod({ month: '2026-11' });
  const a = session('aaaaaaaa-1', { times: ['2026-11-10 09:00'] });
  const now = new Date('2026-11-12T13:00:00');
  const month = computeStats(selectSessions([a], nov), nov, now);
  assert.deepEqual(month.trend.map(t => t.label), ['10월 5주차 (11-01 ~ 11-01)', '1주차 (11-02 ~ 11-08)', '2주차 (11-09 ~ 11-15)']);
  const week = computeStats(selectSessions([a], NOV_W46), NOV_W46, now);
  assert.deepEqual(week.trend.map(t => t.label), ['11-09(월)', '11-10(화)', '11-11(수)', '11-12(목)']);
  assert.equal(weekSlices(nov, now).length, 3);
});
