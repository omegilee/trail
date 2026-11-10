import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadState, saveState, listStates, newState } from '../scripts/lib/state.mjs';
import { useDataDir } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

test('없는 상태는 null', () => {
  useDataDir();
  assert.equal(loadState('nope'), null);
});

test('상태 저장·로드·목록', () => {
  useDataDir();
  const s = newState({ sessionId: 's1', projectRoot: '/p', projectDir: '/t/p', startedAt: '2026-11-10T14:30:00', transcriptPath: '/x.jsonl' });
  assert.equal(s.status, 'closed');
  assert.equal(s.stage, 'none');
  assert.equal(s.session, 'active');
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
  assert.equal(loadState('s1').evidence.length, 20);
});
