import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { main } from '../scripts/cli.mjs';
import { openSession, persist } from '../scripts/lib/session.mjs';
import { loadState, saveState } from '../scripts/lib/state.mjs';
import { summaryPath, transcriptFilePath, ensureSessionFolder } from '../scripts/lib/store.mjs';
import { parseDoc } from '../scripts/lib/frontmatter.mjs';
import { tmpDir, useDataDir, writeFile, makeGitRepo } from './helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let repo;
beforeEach(() => {
  useDataDir();
  repo = makeGitRepo();
  writeFile(path.join(repo, '.claude/trail.yaml'), `storage: ${tmpDir()}\nsummary:\n  mode: manual\n`);
});

// 대화가 한 번 오간 세션(폴더가 있는 세션)을 만든다.
function startSession(id = 'a1b2c3d4-0000') {
  const o = openSession({ session_id: id, cwd: repo, transcript_path: '' });
  return persist(ensureSessionFolder(o.state, o.config), o.config);
}

test('status done → done 폴더, (수동) 사유 기록', async () => {
  startSession();
  const r = await main(['status', 'done', 'PR', '없이', '끝냄'], repo);
  assert.equal(r.code, 0, r.out);
  const s = loadState('a1b2c3d4-0000');
  assert.deepEqual([s.status, s.statusSource, s.statusReason], ['done', 'manual', 'PR 없이 끝냄']);
  assert.ok(s.folder.startsWith('done/'));
  assert.equal(parseDoc(fs.readFileSync(summaryPath(s), 'utf8')).data.판정, '수동');
});

test('status auto → 기본·시간 규칙으로 복귀', async () => {
  startSession();
  await main(['status', '계획'], repo);
  const r = await main(['status', 'auto'], repo);
  assert.equal(r.code, 0, r.out);
  const s = loadState('a1b2c3d4-0000');
  assert.deepEqual([s.status, s.statusSource], ['in-progress', 'default']);
  assert.ok(s.folder.startsWith('in-progress/'));
});

test('status 중단 사유 --by → dropped 폴더, 판정은 호출자 이름', async () => {
  startSession();
  const r = await main(['status', '중단', '방향', '바뀜', '--by', 'pr-watch'], repo);
  assert.equal(r.code, 0, r.out);
  const s = loadState('a1b2c3d4-0000');
  assert.deepEqual([s.status, s.statusBy, s.statusReason], ['dropped', 'pr-watch', '방향 바뀜']);
  assert.ok(s.folder.startsWith('dropped/'));
  assert.equal(parseDoc(fs.readFileSync(summaryPath(s), 'utf8')).data.판정, 'pr-watch');
});

test('status 완료와 done 모두 허용', async () => {
  startSession();
  assert.equal((await main(['status', '완료'], repo)).code, 0);
  assert.equal(loadState('a1b2c3d4-0000').status, 'done');
  assert.equal((await main(['status', 'in-progress'], repo)).code, 0);
  assert.equal(loadState('a1b2c3d4-0000').status, 'in-progress');
});

test('--session으로 지난 세션 지정 (ID 앞부분)', async () => {
  startSession('aaaaaaaa-1');
  const s2 = startSession('bbbbbbbb-1');
  saveState({ ...s2, lastActivity: '2000-01-01T00:00:00' });
  const r = await main(['status', 'planned', '--session', 'bbbbbbbb'], repo);
  assert.equal(r.code, 0, r.out);
  assert.equal(loadState('bbbbbbbb-1').status, 'planned');
  assert.equal(loadState('aaaaaaaa-1').status, 'in-progress');
});

test('현재 세션은 가장 최근 활동한 active 세션', async () => {
  const a = startSession('aaaaaaaa-1');
  saveState({ ...a, lastActivity: '2026-11-10T10:00:00' });
  const b = startSession('bbbbbbbb-1');
  saveState({ ...b, lastActivity: '2026-11-10T11:00:00' });
  await main(['status', 'planned'], repo);
  assert.equal(loadState('bbbbbbbb-1').status, 'planned');
});

test('TRAIL_SESSION_ID가 있으면 그 세션이 현재 세션', async () => {
  startSession('aaaaaaaa-1');
  const b = startSession('bbbbbbbb-1');
  saveState({ ...b, lastActivity: '2000-01-01T00:00:00' });
  process.env.TRAIL_SESSION_ID = 'bbbbbbbb-1';
  try {
    await main(['status', 'planned'], repo);
  } finally {
    delete process.env.TRAIL_SESSION_ID;
  }
  assert.equal(loadState('bbbbbbbb-1').status, 'planned');
  assert.equal(loadState('aaaaaaaa-1').status, 'in-progress');
});

test('CLAUDE_PLUGIN_DATA가 없으면 TRAIL_DATA_DIR을 데이터 폴더로 씀', async () => {
  const dir = process.env.CLAUDE_PLUGIN_DATA;
  startSession();
  delete process.env.CLAUDE_PLUGIN_DATA;
  process.env.TRAIL_DATA_DIR = dir;
  try {
    assert.equal((await main(['status', 'done'], repo)).code, 0);
  } finally {
    process.env.CLAUDE_PLUGIN_DATA = dir;
    delete process.env.TRAIL_DATA_DIR;
  }
  assert.equal(loadState('a1b2c3d4-0000').status, 'done');
});

test('note decision → 결정 사항 섹션에 source: manual', async () => {
  const s = startSession();
  const r = await main(['note', 'decision', 'A안으로', '간다'], repo);
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.readFileSync(summaryPath(s), 'utf8').includes('## 결정 사항\n\n- A안으로 간다 (source: manual)'));
});

test('note rule-violation 옵션과 형식 검증', async () => {
  writeFile(path.join(repo, '.claude/trail.yaml'), `storage: ${tmpDir()}\nrules:\n  id_pattern: "^S-"\n`);
  const s = startSession();
  await main(['note', 'rule-violation', '트레이스', '누락', '--rule', 'X-1', '--severity', 'high', '--file', 'a.ts'], repo);
  assert.ok(fs.readFileSync(summaryPath(s), 'utf8').includes('- [high] X-1 · a.ts — 트레이스 누락 (source: manual) [invalid]'));
});

test('모르는 타입 → code 1', async () => {
  startSession();
  const r = await main(['note', 'nope', 'x'], repo);
  assert.equal(r.code, 1);
  assert.match(r.out, /rule-violation/);
});

test('활성 세션 없음 → code 1 안내문', async () => {
  const r = await main(['status', 'done'], repo);
  assert.equal(r.code, 1);
  assert.match(r.out, /활성 세션을 찾지 못했습니다/);
});

test('알 수 없는 상태 값·명령 → code 1 사용법', async () => {
  startSession();
  assert.equal((await main(['status', 'wip'], repo)).code, 1);
  const r = await main(['what'], repo);
  assert.equal(r.code, 1);
  assert.match(r.out, /사용법/);
});

test('init 두 번째는 덮어쓰지 않음', async () => {
  const d = makeGitRepo();
  assert.equal((await main(['init'], d)).code, 0);
  const f = path.join(d, '.claude/trail.yaml');
  assert.ok(fs.readFileSync(f, 'utf8').includes('# storage:'));
  fs.appendFileSync(f, 'enabled: false\n');
  assert.equal((await main(['init'], d)).code, 1);
  assert.ok(fs.readFileSync(f, 'utf8').endsWith('enabled: false\n'));
});

test('refresh는 없어진 명령(code 1 사용법)', async () => {
  startSession();
  const r = await main(['refresh'], repo);
  assert.equal(r.code, 1);
  assert.match(r.out, /사용법/);
});

test('sync → 밀린 세션만 요약하고 개수 출력', async () => {
  process.env.PATH = `${path.join(root, 'tests/fixtures/bin')}:${process.env.PATH}`;
  process.env.FAKE_CLAUDE_OUT = JSON.stringify({ title: '동기화', summary: '요약됨', entries: {} });
  const a = startSession('aaaaaaaa-1');
  startSession('bbbbbbbb-1');
  fs.appendFileSync(transcriptFilePath(a), '### 사용자 · 10:00\n\n질문\n');
  const r = await main(['sync'], repo);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /밀린 요약 1개/);
  assert.equal(loadState('aaaaaaaa-1').summary, 'done');
  assert.equal(loadState('bbbbbbbb-1').summary, null);
});

test('bin/trail 실행 파일이 CLI를 호출', () => {
  const r = spawnSync(path.join(root, 'bin/trail'), ['what'], { encoding: 'utf8', env: { ...process.env } });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /사용법/);
});

test('[리뷰] TRAIL_SESSION_ID가 다른 프로젝트 세션이면 그 세션을 쓰고 이 프로젝트의 다른 세션은 건드리지 않음', async () => {
  startSession('aaaaaaaa-1');
  const other = makeGitRepo();
  writeFile(path.join(other, '.claude/trail.yaml'), `storage: ${tmpDir()}\n`);
  const o = openSession({ session_id: 'cccccccc-1', cwd: other, transcript_path: '' });
  persist(o.state, o.config);
  process.env.TRAIL_SESSION_ID = 'cccccccc-1';
  try {
    assert.equal((await main(['status', 'done'], repo)).code, 0);
  } finally {
    delete process.env.TRAIL_SESSION_ID;
  }
  assert.equal(loadState('aaaaaaaa-1').status, 'in-progress');
  assert.equal(loadState('cccccccc-1').status, 'done');
});
