import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSection, upsertDoc, renderCustomDoc } from '../scripts/lib/retro/doc.mjs';
import { resolvePeriod } from '../scripts/lib/retro/period.mjs';
import { parseDoc } from '../scripts/lib/frontmatter.mjs';

const NOW = new Date('2026-11-16T09:00:00');
const W45 = resolvePeriod({ week: '2026-W45' });
const W46 = resolvePeriod({ week: '2026-W46' });
const NOV = resolvePeriod({ month: '2026-11' });
const STATS = {
  sessions: 3, questions: 4, missing: 1, topWeekday: '화요일', topHour: '08시',
  byProject: [{ project: 'p1', sessions: 1, questions: 3 }, { project: 'p2', sessions: 2, questions: 1 }],
  trend: [{ label: '11-09(월)', questions: 0 }, { label: '11-10(화)', questions: 4 }], topDays: [],
};
const ITEMS = { decisions: [{ project: 'p1', lines: ['A안 [[summary_aaaaaaaa]]', 'B안 보류 [[summary_aaaaaaaa]]'] }], followUps: [] };
const OK = { llm: 'ok', headline: '숫자를 파고 코드를 뜯었다', done: '- 한 일', improve: '- 개선' };

test('renderSection: 헤드라인 → 프로젝트별 회고(한 일·결정·방식 개선) → 종합 회고(한 일·수치·방식 개선)', () => {
  const text = { ...OK, projects: { p1: { done: '- p1 작업', improve: '- p1 개선' }, p2: { done: '- p2 작업', improve: '' } } };
  const md = renderSection(W46, text, STATS, ITEMS);
  assert.ok(md.startsWith('<!-- trail:week 2026-W46 -->\n\n**숫자를 파고 코드를 뜯었다**\n\n## 프로젝트별 회고\n\n### p1\n\n#### 한 일\n\n- p1 작업'));
  assert.ok(md.trimEnd().endsWith('<!-- /trail:week -->'));
  assert.ok(md.includes('> [!note]- 결정 사항 (2개)\n> - A안 [[summary_aaaaaaaa]]\n> - B안 보류 [[summary_aaaaaaaa]]'));
  assert.ok(md.includes('#### 방식 개선\n\n- p1 개선'));
  assert.ok(md.includes('### p2\n\n#### 한 일\n\n- p2 작업\n\n#### 결정 사항 · 후속 작업\n\n결정 사항: 기록된 항목이 없습니다.'));
  assert.equal(md.match(/#### 방식 개선/g).length, 1); // 비어 있는 프로젝트 방식 개선은 생략
  const overall = md.slice(md.indexOf('## 종합 회고'));
  assert.ok(overall.startsWith('## 종합 회고\n\n### 한 일\n\n- 한 일'));
  assert.ok(overall.includes('| 가장 활발한 요일 | 화요일 |'));
  assert.ok(overall.includes('| p1 | 1 | 3 | 75% |'));
  assert.ok(overall.includes('| 11-10(화) | 4 |'));
  assert.ok(overall.includes('원본 대화 기록이 없는 세션 1개'));
  assert.ok(overall.includes('### 방식 개선\n\n- 개선'));
});

test('renderSection: LLM 실패면 표시에 llm=failed, 수치는 그대로', () => {
  const md = renderSection(W46, { llm: 'failed' }, STATS, ITEMS);
  assert.ok(md.startsWith('<!-- trail:week 2026-W46 llm=failed -->'));
  assert.ok(md.includes('LLM 요약에 실패했습니다'));
  assert.ok(md.includes('| 세션 | 3 |'));
});

test('upsertDoc: 주차 문서·월간 문서 새로 만들기(제목·속성)', () => {
  const week = parseDoc(upsertDoc(null, W45, 'p1', renderSection(W45, OK, STATS, ITEMS), NOW));
  assert.deepEqual(week.data, { 기간: '2026-11-02 ~ 2026-11-08', 범위: 'p1', 주차: '2026-W45', 생성시각: '2026-11-16T09:00:00' });
  assert.ok(week.body.startsWith('\n# 2026-11 1주차 회고\n\n<!-- trail:week 2026-W45 -->'));
  const month = parseDoc(upsertDoc(null, NOV, 'p1', renderSection(NOV, OK, STATS, ITEMS), NOW));
  assert.deepEqual(month.data, { 기간: '2026-11-01 ~ 2026-11-30', 범위: 'p1', 생성시각: '2026-11-16T09:00:00' });
  assert.ok(month.body.startsWith('\n# 2026-11 회고\n\n<!-- trail:month 2026-11 -->'));
});

test('upsertDoc: 같은 섹션은 제자리 교체, 표시 밖 메모는 그대로', () => {
  let doc = upsertDoc(null, W46, '전체', renderSection(W46, { llm: 'failed' }, STATS, ITEMS), NOW);
  doc = doc.replace('# 2026-11 2주차 회고\n', '# 2026-11 2주차 회고\n\n내 메모\n');
  doc = upsertDoc(doc, W46, '전체', renderSection(W46, { ...OK, headline: '다시 만든 주' }, STATS, ITEMS), NOW);
  assert.ok(doc.includes('내 메모'));
  assert.ok(doc.includes('**다시 만든 주**'));
  assert.ok(!doc.includes('llm=failed'));
  assert.equal(doc.match(/<!-- trail:week 2026-W46/g).length, 1);
});

test('renderCustomDoc: 직접 지정한 기간은 단독 문서', () => {
  const p = resolvePeriod({ from: '2026-10-01', to: '2026-10-15' });
  const doc = renderCustomDoc(p, '전체', renderSection(p, OK, STATS, ITEMS), NOW);
  const { data, body } = parseDoc(doc);
  assert.equal(data.기간, '2026-10-01 ~ 2026-10-15');
  assert.ok(body.includes('<!-- trail:custom 기간_2026-10-01_2026-10-15 -->'));
});

test('renderSection: 월간이면 프로젝트의 결정·후속 작업을 주차 → 항목으로 묶고 추이 머리는 주차', () => {
  const items = {
    decisions: [
      { project: 'p1', lines: ['A안 [[summary_aaaaaaaa]]'], week: '[[2026-11_2주차|2주차 (11-09 ~ 11-15)]]' },
      { project: 'p1', lines: ['C안 [[summary_cccccccc]]'], week: '[[2026-11_1주차|1주차 (11-02 ~ 11-08)]]' },
      { project: 'p2', lines: ['B안 [[summary_bbbbbbbb]]'], week: '[[2026-11_1주차|1주차 (11-02 ~ 11-08)]]' },
    ],
    followUps: [], weeks: ['[[2026-11_1주차|1주차 (11-02 ~ 11-08)]]', '[[2026-11_2주차|2주차 (11-09 ~ 11-15)]]'],
  };
  const md = renderSection(NOV, OK, { ...STATS, trendUnit: 'week', trend: [{ label: '1주차 (11-02 ~ 11-08)', questions: 1 }] }, items);
  const p1 = md.slice(md.indexOf('### p1'), md.indexOf('### p2'));
  assert.ok(p1.includes('> [!note]- 결정 사항 (2개)\n> - [[2026-11_1주차|1주차 (11-02 ~ 11-08)]]\n>   - C안 [[summary_cccccccc]]\n> - [[2026-11_2주차|2주차 (11-09 ~ 11-15)]]\n>   - A안'));
  assert.ok(!p1.includes('B안'));
  assert.ok(md.includes('| 주차 | 질문 |'));
});
