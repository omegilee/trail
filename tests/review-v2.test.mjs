// v2 최종 리뷰 지적 재현 테스트
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { newState, saveState, loadState } from '../scripts/lib/state.mjs';
import { ensureSessionFolder, transcriptFilePath, summaryPath, displayName } from '../scripts/lib/store.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { ensureScheduled, cancelScheduled, isAlive } from '../scripts/lib/schedule.mjs';
import { summarizeSession } from '../scripts/lib/summary.mjs';
import { formatEntry } from '../scripts/lib/entries.mjs';
import { parseDoc } from '../scripts/lib/frontmatter.mjs';
import { main } from '../scripts/cli.mjs';
import { dataDir } from '../scripts/lib/paths.mjs';
import { tmpDir, useDataDir, writeFile, makeGitRepo } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
process.env.PATH = `${path.join(here, 'fixtures/bin')}:${process.env.PATH}`;
const ID = 'a1b2c3d4-0000';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 6000) { for (let t = 0; t < ms; t += 50) { if (fn()) return true; await sleep(50); } return false; }

let proj;
beforeEach(() => {
  useDataDir();
  proj = tmpDir();
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.FAKE_CLAUDE_STDIN;
  process.env.FAKE_CLAUDE_OUT = JSON.stringify({ title: 't', summary: 's', entries: {} });
});

function setup(yaml = 'summary:\n  interval_minutes: 0.003\n', id = ID) {
  writeFile(path.join(proj, '.claude/trail.yaml'), yaml);
  let s = newState({ sessionId: id, projectRoot: proj, projectDir: path.join(proj, 'store'), startedAt: '2026-11-11T10:00:00', transcriptPath: '' });
  s = ensureSessionFolder(s, loadConfig(proj));
  fs.appendFileSync(transcriptFilePath(s), '### 사용자 · 10:00\n\n질문\n');
  saveState(s);
  return s;
}

test('[I1] 요약이 실패하면 새 대화 없이 다시 예약하지 않음', async () => {
  setup();
  process.env.FAKE_CLAUDE_OUT = 'not json';
  const log = path.join(proj, 'claude.log');
  process.env.FAKE_CLAUDE_LOG = log;
  await ensureScheduled(ID);
  await sleep(2500);
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0;
  assert.equal(calls, 1);
  assert.equal(loadState(ID).summary, 'failed');
});

function writeV1(id, patch) {
  fs.mkdirSync(path.join(dataDir(), 'sessions'), { recursive: true });
  const projectDir = path.join(proj, 'store');
  const st = { sessionId: id, projectRoot: proj, projectDir, startedAt: '2026-11-01T10:00:00', lastActivity: new Date().toISOString().slice(0, 19),
    session: 'ended', stage: 'none', work: [], evidence: [], uncommitted: 0, statusSource: 'auto', statusReason: null, statusSetAt: 'T',
    summary: 'done', transcriptPath: '', transcriptOffset: 0, title: null, customTitle: null, aiTitle: null, ...patch };
  const name = `${'제목 없음'}_${id.slice(0, 8)}`;
  st.folder = `${st.status}/${name}`;
  const dir = path.join(projectDir, st.folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.md`), '---\n세션: 종료됨\n단계: 없음\n---\n# 예전 요약\n');
  fs.writeFileSync(path.join(dir, `${name}_원문.md`), '# 대화 원문\n\n### 사용자 · 10:00\n\n예전 대화\n');
  fs.writeFileSync(path.join(dataDir(), 'sessions', `${id}.json`), JSON.stringify(st));
}

function startHook(id, extraEnv = {}) {
  return spawnSync(process.execPath, [path.join(root, 'scripts/hook-session-start.mjs')], {
    input: JSON.stringify({ session_id: id, cwd: proj, transcript_path: '', source: 'startup' }),
    env: { ...process.env, TRAIL_INTERNAL: '', ...extraEnv }, encoding: 'utf8',
  });
}

test('[I2] v1의 자동·수동 closed는 dropped/로, done은 done/에 남고 v2 속성으로 바뀜', () => {
  writeFile(path.join(proj, '.claude/trail.yaml'), `storage: ${path.join(proj, 'st')}\nproject: x\n`);
  writeV1('aaaaaaaa-1', { status: 'closed' });
  writeV1('bbbbbbbb-1', { status: 'closed', statusSource: 'manual', statusReason: '접음' });
  writeV1('cccccccc-1', { status: 'done' });
  // v1 상태의 projectDir를 새 세션이 쓰는 위치와 맞춤
  const pd = path.join(proj, 'st', 'x');
  for (const id of ['aaaaaaaa-1', 'bbbbbbbb-1', 'cccccccc-1']) {
    const f = path.join(dataDir(), 'sessions', `${id}.json`);
    const s = JSON.parse(fs.readFileSync(f, 'utf8'));
    fs.cpSync(path.join(s.projectDir, s.folder), path.join(pd, s.folder), { recursive: true });
    s.projectDir = pd;
    fs.writeFileSync(f, JSON.stringify(s));
  }
  fs.mkdirSync(pd, { recursive: true });
  fs.writeFileSync(path.join(pd, '.trail-project'), proj + '\n');
  startHook('dddddddd-1', { TRAIL_SUMMARIZE_DRY: '1' });
  for (const [id, folder] of [['aaaaaaaa-1', 'dropped'], ['bbbbbbbb-1', 'dropped'], ['cccccccc-1', 'done']]) {
    const s = loadState(id);
    assert.equal(s.folder.split('/')[0], folder, id);
    const fm = parseDoc(fs.readFileSync(summaryPath(s), 'utf8')).data;
    assert.equal(fm.세션, undefined, `${id} v1 속성 제거`);
    assert.ok(fm.상태, id);
  }
  assert.equal(fs.existsSync(path.join(pd, 'closed', '제목 없음_aaaaaaaa')), false);
  assert.equal(fs.existsSync(path.join(pd, 'closed', '제목 없음_bbbbbbbb')), false);
});

test('[I3] 요약이 끝난 v1 세션은 업그레이드 직후 다시 요약하지 않음', () => {
  writeFile(path.join(proj, '.claude/trail.yaml'), `storage: ${path.join(proj, 'st')}\nproject: x\n`);
  writeV1('aaaaaaaa-1', { status: 'closed' });
  const f = path.join(dataDir(), 'sessions', 'aaaaaaaa-1.json');
  const s = JSON.parse(fs.readFileSync(f, 'utf8'));
  const pd = path.join(proj, 'st', 'x');
  fs.cpSync(path.join(s.projectDir, s.folder), path.join(pd, s.folder), { recursive: true });
  s.projectDir = pd; fs.writeFileSync(f, JSON.stringify(s));
  fs.writeFileSync(path.join(pd, '.trail-project'), proj + '\n');
  startHook('dddddddd-1', { TRAIL_SUMMARIZE_DRY: '1' });
  const dry = path.join(dataDir(), 'summarize-dry.log');
  spawnSync('sleep', ['0.5']);
  assert.equal(fs.existsSync(dry) ? fs.readFileSync(dry, 'utf8') : '', '');
});

test('[I4] 증분 결과에 섹션이 빠지거나 비면 기존 LLM 항목을 유지', async () => {
  const s = setup('summary:\n  mode: manual\n');
  process.env.FAKE_CLAUDE_OUT = JSON.stringify({ title: 't', summary: 's1', entries: { decision: [{ decision: 'A안' }], 'follow-up': [{ task: '문서화' }] } });
  await summarizeSession(ID);
  fs.appendFileSync(transcriptFilePath(loadState(ID)), '### 사용자 · 10:05\n\n다음\n');
  process.env.FAKE_CLAUDE_OUT = JSON.stringify({ title: 't', summary: 's2', entries: { decision: [] } });
  await summarizeSession(ID);
  const body = parseDoc(fs.readFileSync(summaryPath(loadState(ID)), 'utf8')).body;
  assert.ok(body.includes('- A안 (source: llm)'));
  assert.ok(body.includes('- 문서화 (source: llm)'));
});

test('[I5] 오래된 예약 pid(재부팅 뒤 재사용)는 살아 있어도 무시하고, 다른 프로세스를 죽이지 않음', async () => {
  setup('summary:\n  mode: manual\n');
  const other = spawn('sleep', ['30'], { stdio: 'ignore' });
  const s = loadState(ID);
  saveState({ ...s, schedulerPid: other.pid, scheduledAt: new Date(Date.now() - 3600_000).toISOString() });
  await cancelScheduled(ID);
  assert.ok(isAlive(other.pid), '관계없는 프로세스는 살아 있어야 함');
  other.kill();
  writeFile(path.join(proj, '.claude/trail.yaml'), 'summary:\n  interval_minutes: 5\n');
  const keep = spawn('sleep', ['30'], { stdio: 'ignore' });
  saveState({ ...loadState(ID), schedulerPid: keep.pid, scheduledAt: new Date(Date.now() - 3600_000).toISOString() });
  assert.equal(await ensureScheduled(ID), true, '오래된 예약은 무시하고 새로 예약');
  keep.kill();
  await cancelScheduled(ID);
});

test('[I6] 다른 세션의 잠금이 남아 있어도 SessionStart는 환경을 내보내고 빨리 끝남', () => {
  writeFile(path.join(proj, '.claude/trail.yaml'), `storage: ${path.join(proj, 'st')}\nsummary:\n  mode: manual\n`);
  startHook('s0000000-1');
  fs.writeFileSync(path.join(dataDir(), 'sessions', 's0000000-1.lock'), '');
  const envFile = path.join(proj, 'env.sh');
  const t0 = Date.now();
  startHook('s2222222-1', { CLAUDE_ENV_FILE: envFile });
  assert.ok(fs.readFileSync(envFile, 'utf8').includes("TRAIL_SESSION_ID='s2222222-1'"));
  assert.ok(Date.now() - t0 < 5000);
});

test('[I7] CLI summarize는 요약이 실행 중이면 겹쳐 실행하지 않음', async () => {
  const repo = makeGitRepo();
  writeFile(path.join(repo, '.claude/trail.yaml'), `storage: ${tmpDir()}\nsummary:\n  mode: manual\n`);
  const { openSession, persist } = await import('../scripts/lib/session.mjs');
  const o = openSession({ session_id: ID, cwd: repo, transcript_path: '' });
  persist(o.state, o.config);
  fs.writeFileSync(path.join(dataDir(), 'sessions', `${ID}.summary.lock`), '');
  const log = path.join(proj, 'claude.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const r = await main(['summarize'], repo);
  assert.equal(r.code, 1);
  assert.match(r.out, /실행 중/);
  assert.equal(fs.existsSync(log), false);
});

test('[I8] --session은 다른 프로젝트·꺼진 프로젝트의 cwd에서도 세션 ID로 찾음', async () => {
  const repo = makeGitRepo();
  writeFile(path.join(repo, '.claude/trail.yaml'), `storage: ${tmpDir()}\n`);
  const { openSession, persist } = await import('../scripts/lib/session.mjs');
  const o = openSession({ session_id: ID, cwd: repo, transcript_path: '' });
  persist(o.state, o.config);
  const elsewhere = makeGitRepo();
  writeFile(path.join(elsewhere, '.claude/trail.yaml'), 'enabled: false\n');
  const r = await main(['status', '완료', '--session', ID, '--by', 'pr-watch'], elsewhere);
  assert.equal(r.code, 0, r.out);
  assert.equal(loadState(ID).status, 'done');
});

test('[M1→I] 채움 문구 필터는 정상 값을 지우지 않고, 빈 항목은 쓰지 않음', async () => {
  setup('summary:\n  mode: manual\n');
  process.env.FAKE_CLAUDE_OUT = JSON.stringify({ title: 't', summary: 's', entries: {
    decision: [{ decision: '명시적 타입 변환은 필요 없음' }, { decision: '대화에 언급되지 않음' }],
    'rule-violation': [{ severity: '없음', content: 'N/A' }],
  } });
  await summarizeSession(ID);
  const body = parseDoc(fs.readFileSync(summaryPath(loadState(ID)), 'utf8')).body;
  assert.ok(body.includes('- 명시적 타입 변환은 필요 없음 (source: llm)'));
  assert.ok(!body.includes('-  (source: llm)'));
  assert.ok(!body.includes('## 룰 위반'));
});

test('[M3→I] 원문 문서를 새로 만들면 반영 위치를 머리글로 되돌림', () => {
  const s = setup('summary:\n  mode: manual\n');
  saveState({ ...loadState(ID), summarizedMdBytes: 9999 });
  fs.rmSync(path.join(s.projectDir, s.folder), { recursive: true });
  const again = ensureSessionFolder(loadState(ID), loadConfig(proj));
  assert.equal(again.summarizedMdBytes, Buffer.byteLength('# 대화 원문\n\n'));
});
