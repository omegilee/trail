import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prState } from '../scripts/lib/gh.mjs';
import { refreshProject } from '../scripts/lib/refresh.mjs';
import { newState, saveState, loadState } from '../scripts/lib/state.mjs';
import { applyEvidence } from '../scripts/lib/classify.mjs';
import { ensureSessionFolder, writeFrontmatter } from '../scripts/lib/store.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { tmpDir, useDataDir } from './helpers.mjs';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/bin');
process.env.PATH = `${bin}:${process.env.PATH}`;

beforeEach(() => {
  useDataDir();
  delete process.env.FAKE_GH_FAIL;
  delete process.env.FAKE_GH_STATE;
});

function session(projectDir, id, branch, pr) {
  let s = newState({ sessionId: id, projectRoot: tmpDir(), projectDir, startedAt: '2026-11-10T14:30:00', transcriptPath: '' });
  s = applyEvidence(s, [{ id: 'E3', value: branch, branch }, ...(pr ? [{ id: 'E7', value: 'u', pr, prUrl: 'u' }] : [])], '2026-11-10T14:40:00');
  s = ensureSessionFolder(s, loadConfig(tmpDir()));
  writeFrontmatter(s);
  saveState(s);
  return s;
}

test('prState가 gh 출력을 해석', () => {
  process.env.FAKE_GH_STATE = JSON.stringify({ 1: 'MERGED', 2: 'DRAFT', 3: 'CLOSED' });
  assert.equal(prState(1, tmpDir()), 'merged');
  assert.equal(prState(2, tmpDir()), 'draft');
  assert.equal(prState(3, tmpDir()), 'closed');
  assert.equal(prState(4, tmpDir()), 'open');
});

test('merged면 done 폴더로 이동하고 INDEX에서 빠짐', async () => {
  const dir = tmpDir();
  session(dir, 'aaaaaaaa-1', 'fix/1', 34);
  process.env.FAKE_GH_STATE = JSON.stringify({ 34: 'MERGED' });
  assert.equal(await refreshProject(dir), 1);
  const s = loadState('aaaaaaaa-1');
  assert.equal(s.status, 'done');
  assert.ok(s.folder.startsWith('done/'));
  assert.ok(fs.existsSync(path.join(dir, s.folder, 'summary.md')));
  assert.ok(!fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8').includes('aaaaaaaa'));
});

test('gh 실패면 unknown, 폴더 유지, INDEX에 확인 불가', async () => {
  const dir = tmpDir();
  session(dir, 'aaaaaaaa-1', 'fix/1', 34);
  process.env.FAKE_GH_FAIL = '1';
  assert.equal(await refreshProject(dir), 0);
  const s = loadState('aaaaaaaa-1');
  assert.equal(s.status, 'in-progress');
  assert.ok(fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8').includes('확인 불가'));
});

test('같은 브랜치의 이전 세션(PR 없음)도 함께 done', async () => {
  const dir = tmpDir();
  session(dir, 'aaaaaaaa-1', 'fix/1', null);
  session(dir, 'bbbbbbbb-1', 'fix/1', 34);
  process.env.FAKE_GH_STATE = JSON.stringify({ 34: 'MERGED' });
  assert.equal(await refreshProject(dir), 2);
  assert.equal(loadState('aaaaaaaa-1').status, 'done');
  assert.equal(loadState('bbbbbbbb-1').status, 'done');
});

test('다른 프로젝트 세션은 건드리지 않음', async () => {
  const dir = tmpDir();
  session(tmpDir(), 'cccccccc-1', 'fix/9', 9);
  process.env.FAKE_GH_STATE = JSON.stringify({ 9: 'MERGED' });
  assert.equal(await refreshProject(dir), 0);
  assert.equal(loadState('cccccccc-1').status, 'in-progress');
});
