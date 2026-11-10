import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, applyEvidence, applyPrStates, setManual, setBranch } from '../scripts/lib/classify.mjs';
import { newState } from '../scripts/lib/state.mjs';

const T0 = '2026-11-10T14:30:00';
const T1 = '2026-11-10T15:00:00';
const base = () => newState({ sessionId: 's', projectRoot: '/p', projectDir: '/t', startedAt: T0, transcriptPath: '' });

const cases = [
  ['증거 없음', [], 'none', 'closed'],
  ['이슈만', [{ id: 'E1', value: 'u', issue: 3 }], 'issue', 'planned'],
  ['브랜치 생성', [{ id: 'E3', value: 'b', branch: 'b' }], 'branch', 'in-progress'],
  ['커밋', [{ id: 'E5', value: 'abc1234', branch: 'b' }], 'committed', 'in-progress'],
  ['푸시만', [{ id: 'E6', value: 'git push' }], 'committed', 'in-progress'],
  ['PR 생성', [{ id: 'E7', value: 'u', pr: 5, prUrl: 'u' }], 'pr-open', 'in-progress'],
];
for (const [name, evs, stage, status] of cases) {
  test(`판정: ${name}`, () => {
    const s = applyEvidence(base(), evs, T1);
    assert.deepEqual(classify(s), { stage, status });
    assert.deepEqual([s.stage, s.status], [stage, status]);
  });
}

const twoPrs = () => applyEvidence(base(), [
  { id: 'E3', value: 'a', branch: 'a' }, { id: 'E7', value: 'u1', pr: 1, prUrl: 'u1' },
  { id: 'E3', value: 'b', branch: 'b' }, { id: 'E7', value: 'u2', pr: 2, prUrl: 'u2' },
], T1);

test('PR 둘 중 하나만 merged면 pr-open', () => {
  const s = applyPrStates(twoPrs(), { 1: 'merged', 2: 'open' }, T1);
  assert.deepEqual([s.stage, s.status], ['pr-open', 'in-progress']);
});

test('모두 merged면 done', () => {
  const s = applyPrStates(twoPrs(), { 1: 'merged', 2: 'merged' }, T1);
  assert.deepEqual([s.stage, s.status], ['pr-merged', 'done']);
});

test('모두 closed면 closed로 하락', () => {
  const s = applyPrStates(twoPrs(), { 1: 'closed', 2: 'closed' }, T1);
  assert.deepEqual([s.stage, s.status], ['pr-closed', 'closed']);
});

test('unknown은 이전 PR 상태 유지', () => {
  let s = applyPrStates(twoPrs(), { 1: 'merged', 2: 'merged' }, T1);
  s = applyPrStates(s, { 1: 'unknown', 2: 'unknown' }, T1);
  assert.equal(s.status, 'done');
  assert.equal(s.work.find(w => w.pr === 1).prState, 'merged');
});

test('auto는 stage를 내리지 않음', () => {
  let s = applyEvidence(base(), [{ id: 'E7', value: 'u', pr: 5, prUrl: 'u' }], T1);
  s = applyEvidence(s, [{ id: 'E3', value: 'c', branch: 'c' }], T1);
  assert.equal(s.stage, 'pr-open');
});

test('manual 이후 새 증거는 상태를 바꾸지 않고 플래그만', () => {
  let s = setManual(base(), 'closed', '접음', T0);
  s = applyEvidence(s, [{ id: 'E7', value: 'u', pr: 9, prUrl: 'u' }], T1);
  assert.equal(s.status, 'closed');
  assert.equal(s.statusSource, 'manual');
  assert.equal(s.newEvidenceAfterManual, true);
  assert.equal(s.evidence.length, 1);
});

test('auto로 해제하면 증거로 재판정', () => {
  let s = setManual(base(), 'closed', '접음', T0);
  s = applyEvidence(s, [{ id: 'E7', value: 'u', pr: 9, prUrl: 'u' }], T1);
  s = setManual(s, 'auto', null, T1);
  assert.deepEqual([s.status, s.statusSource, s.newEvidenceAfterManual, s.statusReason], ['in-progress', 'auto', false, null]);
});

test('manual은 뒤로도 이동 가능 (done → in-progress)', () => {
  let s = applyPrStates(twoPrs(), { 1: 'merged', 2: 'merged' }, T1);
  s = setManual(s, 'in-progress', '재작업', T1);
  assert.deepEqual([s.status, s.statusReason, s.statusSetAt], ['in-progress', '재작업', T1]);
});

test('브랜치 이름에서 issue를 work에 채우고 같은 브랜치는 합침', () => {
  const s = applyEvidence(base(), [
    { id: 'E3', value: 'fix/12-x', branch: 'fix/12-x' },
    { id: 'E5', value: 'abc1234', branch: 'fix/12-x' },
  ], T1);
  assert.deepEqual(s.work, [{ branch: 'fix/12-x', issue: 12 }]);
});

test('PR은 마지막으로 언급된 브랜치에 붙음', () => {
  const s = applyEvidence(base(), [
    { id: 'E3', value: 'b', branch: 'b' }, { id: 'E7', value: 'u', pr: 3, prUrl: 'u' },
  ], T1);
  assert.deepEqual(s.work, [{ branch: 'b', pr: 3, prUrl: 'u', prState: 'open' }]);
});

test('setBranch(E4)는 work만 채우고 stage는 그대로', () => {
  const s = setBranch(base(), 'feat/3-y');
  assert.deepEqual(s.work, [{ branch: 'feat/3-y', issue: 3 }]);
  assert.equal(s.stage, 'none');
});

test('auto 판정이 바뀌면 statusSetAt 갱신', () => {
  const s = applyEvidence(base(), [{ id: 'E3', value: 'b', branch: 'b' }], T1);
  assert.equal(s.statusSetAt, T1);
});
