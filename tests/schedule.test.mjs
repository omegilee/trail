import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureScheduled, cancelScheduled, isAlive, runSummaryNow, summaryDelayMs, FIRST_SUMMARY_DELAY_MS } from '../scripts/lib/schedule.mjs';
import { newState, saveState, loadState } from '../scripts/lib/state.mjs';
import { ensureSessionFolder, transcriptFilePath, syncFolder } from '../scripts/lib/store.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { dataDir } from '../scripts/lib/paths.mjs';
import { tmpDir, useDataDir, writeFile } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
process.env.PATH = `${path.join(here, 'fixtures/bin')}:${process.env.PATH}`;
const ID = 'a1b2c3d4-0000';
const OUT = JSON.stringify({ title: '예약 테스트', summary: '요약됨', entries: {} });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 6000) {
  for (let t = 0; t < ms; t += 50) { if (fn()) return true; await sleep(50); }
  return false;
}

let root;
beforeEach(() => {
  useDataDir();
  root = tmpDir();
  process.env.FAKE_CLAUDE_OUT = OUT;
  delete process.env.FAKE_CLAUDE_LOG;
});

function setup(yaml = 'summary:\n  interval_minutes: 0.005\n') {
  writeFile(path.join(root, '.claude/trail.yaml'), yaml);
  let s = newState({ sessionId: ID, projectRoot: root, projectDir: tmpDir(), startedAt: '2026-11-11T10:00:00', transcriptPath: '' });
  s = ensureSessionFolder(s, loadConfig(root));
  fs.appendFileSync(transcriptFilePath(s), '### 사용자 · 10:00\n\n질문\n');
  saveState(s);
  return s;
}

test('연달아 ensureScheduled를 불러도 예약 프로세스는 하나', async () => {
  setup();
  const r = await Promise.all([ensureScheduled(ID), ensureScheduled(ID), ensureScheduled(ID)]);
  assert.equal(r.filter(Boolean).length, 1);
  const s = loadState(ID);
  assert.ok(isAlive(s.schedulerPid));
  assert.ok(s.scheduledAt);
  await until(() => loadState(ID).summary === 'done');
});

test('예약 시간이 지나면 요약이 실행되고 예약 필드가 비워짐', async () => {
  setup();
  await ensureScheduled(ID);
  assert.ok(await until(() => loadState(ID).summary === 'done'), '요약 실행');
  const s = loadState(ID);
  assert.deepEqual([s.schedulerPid, s.scheduledAt], [null, null]);
});

test('cancelScheduled 뒤에는 요약이 실행되지 않음', async () => {
  setup('summary:\n  interval_minutes: 0.01\n');
  await ensureScheduled(ID);
  const pid = loadState(ID).schedulerPid;
  await cancelScheduled(ID);
  assert.ok(await until(() => !isAlive(pid), 2000), '프로세스 종료');
  await sleep(900);
  assert.equal(loadState(ID).summary, null);
  assert.equal(loadState(ID).schedulerPid, null);
});

test('예약 사이에 폴더가 옮겨져도 실행 시점 경로로 요약', async () => {
  setup('summary:\n  interval_minutes: 0.01\n');
  await ensureScheduled(ID);
  const moved = syncFolder({ ...loadState(ID), status: 'planned' });
  saveState(moved);
  assert.ok(await until(() => loadState(ID).summary === 'done'));
  assert.ok(loadState(ID).folder.startsWith('planned/'));
});

test('첫 요약은 10초 뒤, 요약이 한 번 된 뒤로는 interval_minutes 주기', () => {
  const config = { summary: { intervalMinutes: 10 } };
  const s = newState({ sessionId: ID, projectRoot: '/p', projectDir: '/t', startedAt: '2026-11-11T13:18:00', transcriptPath: '' });
  assert.equal(FIRST_SUMMARY_DELAY_MS, 10_000);
  assert.equal(summaryDelayMs(s, config), 10_000);
  assert.equal(summaryDelayMs({ ...s, summary: 'done', summaryAt: '2026-11-11T13:19:00' }, config), 600_000);
  assert.equal(summaryDelayMs({ ...s, summary: 'failed' }, config), 600_000, '첫 요약이 실패하면 주기를 따름');
  assert.equal(summaryDelayMs(s, { summary: { intervalMinutes: 0.01 } }), 600, '주기가 10초보다 짧으면 주기');
});

test('ensureScheduled가 첫 요약을 10초 뒤로 예약', async () => {
  setup('summary:\n  interval_minutes: 10\n');
  const now = new Date();
  await ensureScheduled(ID, now);
  const s = loadState(ID);
  assert.equal(new Date(s.scheduledAt).getTime() - now.getTime(), 10_000);
  await cancelScheduled(ID);
});

test('manual 모드에서는 예약하지 않음', async () => {
  setup('summary:\n  mode: manual\n  interval_minutes: 0.005\n');
  assert.equal(await ensureScheduled(ID), false);
  assert.equal(loadState(ID).schedulerPid, null);
});

test('요약 잠금이 잡혀 있으면 summarize.mjs는 바로 종료', () => {
  setup();
  fs.mkdirSync(path.join(dataDir(), 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(dataDir(), 'sessions', `${ID}.summary.lock`), '');
  process.env.FAKE_CLAUDE_LOG = path.join(root, 'claude.log');
  const r = spawnSync(process.execPath, [path.join(here, '../scripts/summarize.mjs'), ID], { env: { ...process.env, TRAIL_INTERNAL: '1' } });
  assert.equal(r.status, 0);
  assert.equal(fs.existsSync(process.env.FAKE_CLAUDE_LOG), false);
  assert.equal(loadState(ID).summary, null);
});

test('runSummaryNow는 기다리지 않고 요약을 실행', async () => {
  setup();
  runSummaryNow(ID);
  assert.ok(await until(() => loadState(ID).summary === 'done'));
});
