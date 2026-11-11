import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadState, saveState, listStates, newState, normalizeState } from '../scripts/lib/state.mjs';
import { useDataDir } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

test('없는 상태는 null', () => {
  useDataDir();
  assert.equal(loadState('nope'), null);
});

test('상태 저장·로드·목록', () => {
  useDataDir();
  const s = newState({ sessionId: 's1', projectRoot: '/p', projectDir: '/t/p', startedAt: '2026-11-10T14:30:00', transcriptPath: '/x.jsonl' });
  assert.equal(s.status, 'in-progress');
  assert.equal(s.summarizedMdBytes, 0);
  saveState(s);
  assert.deepEqual(loadState('s1'), s);
  assert.deepEqual(listStates().map(x => x.sessionId), ['s1']);
});

test('동시 withLock 20회에서 증거 20개 모두 보존', async () => {
  const dir = useDataDir();
  saveState(newState({ sessionId: 's1', projectRoot: '/p', projectDir: '/t/p', startedAt: '2026-11-10T14:30:00', transcriptPath: '' }));
  const worker = path.join(here, 'fixtures/lock-worker.mjs');
  await Promise.all(Array.from({ length: 20 }, (_, i) => new Promise((resolve, reject) => {
    const c = fork(worker, ['s1', String(i)], { env: { ...process.env, CLAUDE_PLUGIN_DATA: dir } });
    c.on('exit', code => (code === 0 ? resolve() : reject(new Error('worker ' + code))));
  })));
  assert.equal(loadState('s1').lockCount, 20);
});

test('v1 상태 JSON 정규화: closed→dropped(v1 명시 지정으로 유지), 증거 필드 제거', () => {
  const v1 = { sessionId: 's', projectRoot: '/p', projectDir: '/t', folder: 'closed/x_s', startedAt: 'T', lastActivity: 'T',
    session: 'ended', endReason: 'other', status: 'closed', stage: 'none', statusSource: 'auto', statusReason: null, statusSetAt: 'T',
    work: [], evidence: [], uncommitted: 0, newEvidenceAfterManual: false, currentBranch: 'b', summary: null };
  const s = normalizeState(v1);
  assert.equal(s.status, 'dropped');
  assert.deepEqual([s.statusSource, s.statusBy, s.migratedFromV1], ['manual', 'v1', true]);
  for (const k of ['stage', 'work', 'evidence', 'session', 'endReason', 'uncommitted', 'newEvidenceAfterManual', 'currentBranch']) assert.ok(!(k in s), k);
  assert.deepEqual([s.summarizedMdBytes, s.summaryAt, s.schedulerPid, s.scheduledAt], [0, null, null, null]);
});

test('v1 manual 상태는 유지, in-progress·planned·done은 그대로', () => {
  const s = normalizeState({ sessionId: 's', status: 'done', statusSource: 'manual', statusReason: 'r' });
  assert.deepEqual([s.status, s.statusSource, s.statusReason], ['done', 'manual', 'r']);
});

test('loadState는 정규화된 상태를 돌려줌', () => {
  useDataDir();
  saveState({ sessionId: 'v1', status: 'closed', statusSource: 'auto', evidence: [] });
  assert.equal(loadState('v1').status, 'dropped');
  assert.ok(!('evidence' in loadState('v1')));
});
