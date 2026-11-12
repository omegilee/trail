import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSection, upsertMonthDoc, renderCustomDoc } from '../scripts/lib/retro/doc.mjs';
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
const ITEMS = { decisions: [{ head: 'p1 · 로그인 [[summary_aaaaaaaa]]', lines: ['A안', 'B안 보류'] }], followUps: [] };
const OK = { llm: 'ok', headline: '숫자를 파고 코드를 뜯었다', done: '- 한 일', improve: '- 개선' };

test('renderSection: 표시·제목·헤드라인·수치 표·모음·방식 개선', () => {
  const md = renderSection(W46, OK, STATS, ITEMS);
  assert.ok(md.startsWith('<!-- trail:week 2026-W46 -->\n## 2주차 (11-09 ~ 11-15)'));
  assert.ok(md.trimEnd().endsWith('<!-- /trail:week -->'));
  assert.ok(md.includes('**숫자를 파고 코드를 뜯었다**'));
  assert.ok(md.includes('| 가장 활발한 요일 | 화요일 |'));
  assert.ok(md.includes('| p1 | 1 | 3 | 75% |'));
  assert.ok(md.includes('| 11-10(화) | 4 |'));
  assert.ok(md.includes('원본 대화 기록이 없는 세션 1개'));
  assert.ok(md.includes('> [!note]- 결정 사항 (2개)\n> - p1 · 로그인 [[summary_aaaaaaaa]]\n>   - A안\n>   - B안 보류'));
  assert.ok(md.includes('후속 작업: 기록된 항목이 없습니다.'));
  assert.ok(md.includes('### 방식 개선\n\n- 개선'));
});

test('renderSection: LLM 실패면 표시에 llm=failed, 수치는 그대로', () => {
  const md = renderSection(W46, { llm: 'failed' }, STATS, ITEMS);
  assert.ok(md.startsWith('<!-- trail:week 2026-W46 llm=failed -->'));
  assert.ok(md.includes('LLM 요약에 실패했습니다'));
  assert.ok(md.includes('| 세션 | 3 |'));
});

test('upsertMonthDoc: 새 파일, 주 추가는 최신이 위, 월간은 맨 위, 속성 갱신', () => {
  let doc = upsertMonthDoc(null, W45, 'p1', renderSection(W45, OK, STATS, ITEMS), NOW);
  doc = upsertMonthDoc(doc, W46, 'p1', renderSection(W46, OK, STATS, ITEMS), NOW);
  doc = upsertMonthDoc(doc, NOV, 'p1', renderSection(NOV, OK, STATS, ITEMS), NOW);
  const { data, body } = parseDoc(doc);
  assert.deepEqual(data, { 기간: '2026-11-01 ~ 2026-11-30', 범위: 'p1', 주간: ['W45', 'W46'], 월간: '완료', 생성시각: '2026-11-16T09:00:00' });
  assert.ok(body.startsWith('\n# 2026-11 회고\n'));
  const order = ['trail:month 2026-11', 'trail:week 2026-W46', 'trail:week 2026-W45'].map(k => body.indexOf(k));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('upsertMonthDoc: 같은 섹션은 제자리 교체, 표시 밖 메모와 다른 주는 그대로', () => {
  let doc = upsertMonthDoc(null, W45, '전체', renderSection(W45, OK, STATS, ITEMS), NOW);
  doc = upsertMonthDoc(doc, W46, '전체', renderSection(W46, { llm: 'failed' }, STATS, ITEMS), NOW);
  doc = doc.replace('# 2026-11 회고\n', '# 2026-11 회고\n\n내 메모\n');
  doc = upsertMonthDoc(doc, W46, '전체', renderSection(W46, { ...OK, headline: '다시 만든 주' }, STATS, ITEMS), NOW);
  assert.ok(doc.includes('내 메모'));
  assert.ok(doc.includes('**다시 만든 주**'));
  assert.ok(!doc.includes('llm=failed'));
  assert.equal(doc.match(/<!-- trail:week 2026-W46/g).length, 1);
  assert.ok(doc.includes('<!-- trail:week 2026-W45 -->'));
  assert.equal(parseDoc(doc).data.월간, '대기');
});

test('renderCustomDoc: 직접 지정한 기간은 단독 문서', () => {
  const p = resolvePeriod({ from: '2026-10-01', to: '2026-10-15' });
  const doc = renderCustomDoc(p, '전체', renderSection(p, OK, STATS, ITEMS), NOW);
  const { data, body } = parseDoc(doc);
  assert.equal(data.기간, '2026-10-01 ~ 2026-10-15');
  assert.ok(body.includes('<!-- trail:custom 기간_2026-10-01_2026-10-15 -->'));
});

test('renderSection: 월간이면 결정·후속 작업을 주차 → 세션 → 항목으로 묶고 추이 머리는 주차', () => {
  const items = {
    decisions: [
      { head: 'p1 · 로그인 [[summary_aaaaaaaa]]', lines: ['A안'], week: '2주차 (11-09 ~ 11-15)' },
      { head: 'p2 · 배포 [[summary_bbbbbbbb]]', lines: ['B안'], week: '1주차 (11-02 ~ 11-08)' },
    ],
    followUps: [], weeks: ['1주차 (11-02 ~ 11-08)', '2주차 (11-09 ~ 11-15)'],
  };
  const md = renderSection(NOV, OK, { ...STATS, trendUnit: 'week', trend: [{ label: '1주차 (11-02 ~ 11-08)', questions: 1 }] }, items);
  assert.ok(md.includes('> - 1주차 (11-02 ~ 11-08)\n>   - p2 · 배포 [[summary_bbbbbbbb]]\n>     - B안\n> - 2주차 (11-09 ~ 11-15)\n>   - p1 · 로그인'));
  assert.ok(md.includes('| 주차 | 질문 |'));
});
