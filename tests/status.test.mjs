import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStatus, applyTimeRules, setStatus, STATUSES } from '../scripts/lib/status.mjs';
import { newState } from '../scripts/lib/state.mjs';

const base = { sessionId: 's1', projectRoot: '/p', projectDir: '/t', startedAt: '2026-11-01T09:00:00', transcriptPath: '' };
const T = { idleDropDays: 3, idleDoneDays: 7 };
const at = (d, h = 9) => new Date(2026, 10, d, h, 0);

test('STATUSES', () => assert.deepEqual(STATUSES, ['planned', 'in-progress', 'dropped', 'done']));

test('parseStatus 한글·영어·auto', () => {
  assert.equal(parseStatus('계획'), 'planned');
  assert.equal(parseStatus('진행중'), 'in-progress');
  assert.equal(parseStatus('중단'), 'dropped');
  assert.equal(parseStatus('완료'), 'done');
  assert.equal(parseStatus('done'), 'done');
  assert.equal(parseStatus('auto'), 'auto');
  assert.equal(parseStatus('wip'), null);
  assert.equal(parseStatus(undefined), null);
});

test('새 세션 기본값: 진행중·기본', () => {
  const s = newState(base);
  assert.deepEqual([s.status, s.statusSource, s.statusBy], ['in-progress', 'default', null]);
});

test('무활동 2일 → 진행중, 3일 → 중단, 7일 → 완료 (로컬 시각 기준)', () => {
  const s = { ...newState(base), lastActivity: '2026-11-01T09:00:00' };
  assert.equal(applyTimeRules(s, at(3), T).status, 'in-progress');
  const d = applyTimeRules(s, at(4), T);
  assert.deepEqual([d.status, d.statusSource, d.statusReason], ['dropped', 'time', '3일 무활동']);
  const e = applyTimeRules(s, at(8), T);
  assert.deepEqual([e.status, e.statusSource, e.statusReason], ['done', 'time', '7일 무활동']);
});

test('설정한 일수가 사유에 들어감', () => {
  const s = { ...newState(base), lastActivity: '2026-11-01T09:00:00' };
  assert.equal(applyTimeRules(s, at(6), { idleDropDays: 5, idleDoneDays: 10 }).statusReason, '5일 무활동');
});

test('바뀔 때만 statusSetAt 갱신', () => {
  const s = { ...newState(base), lastActivity: '2026-11-01T09:00:00', statusSetAt: 'X' };
  assert.equal(applyTimeRules(s, at(2), T).statusSetAt, 'X');
  assert.notEqual(applyTimeRules(s, at(4), T).statusSetAt, 'X');
});

test('명시적 지정은 시간 규칙이 덮지 않음', () => {
  const s = setStatus({ ...newState(base), lastActivity: '2026-11-01T09:00:00' }, 'planned', '나중에', null, 'T1');
  assert.equal(applyTimeRules(s, at(20), T).status, 'planned');
});

test('자동 중단 뒤 활동하면(lastActivity 갱신) 진행중으로 돌아옴', () => {
  let s = applyTimeRules({ ...newState(base), lastActivity: '2026-11-01T09:00:00' }, at(5), T);
  assert.equal(s.status, 'dropped');
  s = applyTimeRules({ ...s, lastActivity: '2026-11-05T09:00:00' }, at(5, 10), T);
  assert.deepEqual([s.status, s.statusSource, s.statusReason], ['in-progress', 'default', null]);
});

test('setStatus --by는 statusBy에 기록', () => {
  const s = setStatus(newState(base), 'done', 'PR #34 머지', 'pr-watch', 'T1');
  assert.deepEqual([s.status, s.statusSource, s.statusBy, s.statusReason, s.statusSetAt], ['done', 'manual', 'pr-watch', 'PR #34 머지', 'T1']);
});

test('setStatus auto → 기본·시간 규칙으로 복귀', () => {
  let s = setStatus({ ...newState(base), lastActivity: '2026-11-01T09:00:00' }, 'done', null, 'x', 'T1');
  s = setStatus(s, 'auto', null, null, '2026-11-10T09:00:00', T);
  assert.deepEqual([s.status, s.statusSource, s.statusBy], ['done', 'time', null]);
});

test('setStatus 알 수 없는 값은 예외', () => {
  assert.throws(() => setStatus(newState(base), 'wip', null, null, 'T'));
});
