import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpDir, makeGitRepo, writeFile } from './helpers.mjs';
import { parseDoc } from '../scripts/lib/frontmatter.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(root, 'tests/fixtures/transcript.jsonl');
const OUT = JSON.stringify({ title: '요약 제목', summary: '요약됨', entries: { decision: [{ decision: 'A안' }] } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 6000) {
  for (let t = 0; t < ms; t += 50) { if (fn()) return true; await sleep(50); }
  return false;
}

function env() {
  const home = tmpDir('trail-home-');
  return {
    home,
    vars: { ...process.env, HOME: home, CLAUDE_PLUGIN_DATA: path.join(home, 'data'), PATH: `${root}/tests/fixtures/bin:${process.env.PATH}`,
      TRAIL_INTERNAL: '', FAKE_CLAUDE_OUT: OUT },
  };
}

function run(hook, input, e, extra = {}) {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', `hook-${hook}.mjs`)], {
    input: typeof input === 'string' ? input : JSON.stringify(input), env: { ...e.vars, ...extra }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return r;
}

function repoWithConfig(yaml = 'summary:\n  mode: manual\n') {
  const repo = makeGitRepo();
  writeFile(path.join(repo, '.claude/trail.yaml'), yaml);
  return repo;
}

const ID = 'a1b2c3d4-0000';
const base = (repo, id = ID, transcript = fixture) => ({ session_id: id, transcript_path: transcript, cwd: repo });
const projectDir = (e, repo) => path.join(e.home, 'trail', path.basename(repo));
const stateOf = (e, id = ID) => JSON.parse(fs.readFileSync(path.join(e.vars.CLAUDE_PLUGIN_DATA, 'sessions', `${id}.json`), 'utf8'));
const writeState = (e, id, patch) => {
  const f = path.join(e.vars.CLAUDE_PLUGIN_DATA, 'sessions', `${id}.json`);
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...patch }));
};
function onlySession(e, repo, status) {
  const dir = path.join(projectDir(e, repo), status);
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  assert.equal(names.length, 1, `${status}: ${names}`);
  return path.join(dir, names[0]);
}
const sum = dir => path.join(dir, `summary_${dir.slice(-8)}.md`);
const raw = dir => path.join(dir, `conversation_${dir.slice(-8)}.md`);
const fm = dir => parseDoc(fs.readFileSync(sum(dir), 'utf8')).data;
const copyFixture = e => { const t = path.join(e.home, 't.jsonl'); fs.copyFileSync(fixture, t); return t; };

test('startup만으로는 파일을 만들지 않고, 첫 응답 완료 때 in-progress 폴더·INDEX 생성', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e);
  assert.equal(fs.existsSync(path.join(e.home, 'trail')), false, '시작만으로는 파일 없음');
  run('stop', base(repo), e);
  const dir = onlySession(e, repo, 'in-progress');
  assert.match(path.basename(dir), /^\d{4}-\d{2}-\d{2}_\d{4}_제목 없음_a1b2c3d4$/);
  assert.deepEqual([fm(dir).상태, fm(dir).판정], ['진행중', '기본']);
  assert.ok(fs.existsSync(raw(dir)));
  assert.ok(fs.readFileSync(path.join(projectDir(e, repo), 'INDEX.md'), 'utf8').includes('제목 없음_a1b2c3d4'));
});

test('질문 제출 → 마지막활동만 갱신, 원문은 그대로', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e);
  writeState(e, ID, { lastActivity: '2000-01-01T00:00:00' });
  run('prompt', { ...base(repo), prompt: 'hi' }, e);
  assert.notEqual(stateOf(e).lastActivity, '2000-01-01T00:00:00');
  assert.equal(fs.existsSync(path.join(e.home, 'trail')), false, '질문 제출만으로는 파일 없음');
});

test('Stop → 원문 덧붙임(중복 없음), 예약 1개, 주기가 지나면 요약', async () => {
  const e = env(); const repo = repoWithConfig('summary:\n  interval_minutes: 0.005\n');
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('stop', base(repo), e);
  run('stop', base(repo), e);
  const t = fs.readFileSync(raw(onlySession(e, repo, 'in-progress')), 'utf8');
  assert.equal((t.match(/로그인 버그 고쳐줘/g) || []).length, 1);
  assert.ok(await until(() => stateOf(e).summary === 'done'), '예약 요약 실행');
  const s = stateOf(e);
  assert.equal(s.summarizedMdBytes, fs.statSync(raw(onlySession(e, repo, 'in-progress'))).size);
});

test('SessionEnd → 예약 취소 + 밀린 대화 있으면 즉시 요약', async () => {
  const e = env(); const repo = repoWithConfig('summary:\n  interval_minutes: 5\n');
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('stop', base(repo), e);
  const pid = stateOf(e).schedulerPid;
  assert.ok(pid);
  run('session-end', { ...base(repo), reason: 'other' }, e);
  assert.equal(stateOf(e).schedulerPid, null);
  assert.ok(await until(() => stateOf(e).summary === 'done'), '즉시 요약');
});

test('SessionEnd → 밀린 대화가 없으면 요약하지 않음', async () => {
  const e = env(); const repo = repoWithConfig('summary:\n  interval_minutes: 5\n');
  const log = path.join(e.home, 'claude.log');
  run('session-start', { ...base(repo, ID, path.join(e.home, 'none.jsonl')), source: 'startup' }, e);
  run('session-end', { ...base(repo, ID, path.join(e.home, 'none.jsonl')), reason: 'other' }, e, { FAKE_CLAUDE_LOG: log });
  await sleep(500);
  assert.equal(fs.existsSync(log), false);
});

test('SessionStart → 다른 세션의 밀린 갱신 처리, 이미 최신이면 건너뜀', async () => {
  const e = env(); const repo = repoWithConfig('summary:\n  interval_minutes: 5\n');
  run('session-start', { ...base(repo, 'old00000-1'), source: 'startup' }, e);
  run('stop', base(repo, 'old00000-1'), e);
  // 예약 프로세스가 앱 종료로 사라진 상황
  const pid = stateOf(e, 'old00000-1').schedulerPid;
  process.kill(pid, 'SIGKILL');
  run('session-start', { ...base(repo, 'new00000-1'), source: 'startup' }, e);
  assert.ok(await until(() => stateOf(e, 'old00000-1').summary === 'done'), '시작 때 밀린 요약');
  const log = path.join(e.home, 'claude.log');
  run('session-start', { ...base(repo, 'nnn22222-2'), source: 'startup' }, e, { FAKE_CLAUDE_LOG: log });
  await sleep(500);
  assert.equal(fs.existsSync(log), false, '이미 최신이면 다시 요약 안 함');
});

test('SessionStart → 3일 지난 다른 세션은 dropped 폴더로, 사유 기록', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo, 'old00000-1'), source: 'startup' }, e);
  run('stop', base(repo, 'old00000-1'), e);
  writeState(e, 'old00000-1', { lastActivity: '2000-01-01T00:00:00' });
  run('session-start', { ...base(repo, 'new00000-1'), source: 'startup' }, e);
  const dir = onlySession(e, repo, 'done');
  assert.deepEqual([fm(dir).상태, fm(dir).판정, fm(dir).판정사유], ['완료', '자동(시간)', '7일 무활동']);
  const s = stateOf(e, 'old00000-1');
  s.lastActivity = new Date(Date.now() - 4 * 86_400_000).toISOString().slice(0, 19);
  s.status = 'in-progress'; s.statusSource = 'default'; s.statusReason = null;
  fs.writeFileSync(path.join(e.vars.CLAUDE_PLUGIN_DATA, 'sessions', 'old00000-1.json'), JSON.stringify(s));
  run('session-start', { ...base(repo, 'nnn22222-2'), source: 'startup' }, e);
  assert.equal(fm(onlySession(e, repo, 'dropped')).판정사유, '3일 무활동');
});

test('질문 제출 → 자동 중단 세션은 진행중으로 복귀, 명시 지정은 유지', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('stop', base(repo), e);
  writeState(e, ID, { lastActivity: '2000-01-01T00:00:00' });
  run('session-start', { ...base(repo, 'other000-1'), source: 'startup' }, e);
  assert.equal(stateOf(e).status, 'done');
  run('prompt', base(repo), e);
  assert.deepEqual([stateOf(e).status, stateOf(e).statusSource], ['in-progress', 'default']);
  writeState(e, ID, { status: 'planned', statusSource: 'manual', lastActivity: '2000-01-01T00:00:00' });
  run('prompt', base(repo), e);
  assert.equal(stateOf(e).status, 'planned');
});

test('CLAUDE_ENV_FILE에 데이터 폴더·세션 ID·전역 설정을 내보냄', () => {
  const e = env(); const repo = repoWithConfig();
  const envFile = path.join(e.home, 'env.sh');
  run('session-start', { ...base(repo), source: 'startup' }, e, { CLAUDE_ENV_FILE: envFile, CLAUDE_PLUGIN_OPTION_SUMMARY_MODEL: 'claude-sonnet-5-5' });
  const text = fs.readFileSync(envFile, 'utf8');
  assert.ok(text.includes(`export TRAIL_DATA_DIR='${e.vars.CLAUDE_PLUGIN_DATA}'`));
  assert.ok(text.includes(`export TRAIL_SESSION_ID='${ID}'`));
  assert.ok(text.includes("export TRAIL_OPT_SUMMARY_MODEL='claude-sonnet-5-5'"));
});

test('세션 제목이 생기면 폴더 이름이 일시_제목_세션ID로 바뀜', () => {
  const e = env(); const repo = repoWithConfig();
  const t = copyFixture(e);
  run('session-start', { ...base(repo, ID, t), source: 'startup' }, e);
  fs.appendFileSync(t, '\n' + JSON.stringify({ type: 'custom-title', customTitle: '내용 확인', sessionId: ID }) + '\n');
  run('stop', base(repo, ID, t), e);
  const dir = onlySession(e, repo, 'in-progress');
  assert.match(path.basename(dir), /^\d{4}-\d{2}-\d{2}_\d{4}_내용 확인_a1b2c3d4$/);
  assert.ok(fs.readFileSync(raw(dir), 'utf8').includes('로그인 버그'));
});

test('resume → 같은 폴더', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('stop', base(repo), e);
  const first = onlySession(e, repo, 'in-progress');
  run('session-end', { ...base(repo), reason: 'other' }, e);
  run('session-start', { ...base(repo), source: 'resume' }, e);
  assert.equal(onlySession(e, repo, 'in-progress'), first);
});

test('TRAIL_INTERNAL=1이면 아무 파일도 만들지 않음', () => {
  const e = env(); const repo = repoWithConfig();
  for (const h of ['session-start', 'prompt', 'stop', 'session-end']) run(h, { ...base(repo), source: 'startup' }, e, { TRAIL_INTERNAL: '1' });
  assert.equal(fs.existsSync(path.join(e.home, 'trail')), false);
});

test('enabled:false 프로젝트는 아무 파일도 만들지 않음', () => {
  const e = env(); const repo = repoWithConfig('enabled: false\n');
  for (const h of ['session-start', 'prompt', 'stop', 'session-end']) run(h, { ...base(repo), source: 'startup' }, e);
  assert.equal(fs.existsSync(path.join(e.home, 'trail')), false);
});

test('깨진 stdin이어도 exit 0', () => {
  const e = env();
  for (const h of ['session-start', 'prompt', 'stop', 'session-end']) run(h, '{not json', e);
});

test('프로젝트로 분류할 수 없는 cwd(git 아님, trail.yaml 없음)는 Inbox에 모임', () => {
  const e = env();
  const d1 = tmpDir(); const d2 = tmpDir();
  for (const [d, id] of [[d1, 'aaaaaaaa-1'], [d2, 'bbbbbbbb-1']]) {
    run('session-start', { ...base(d, id), source: 'startup' }, e);
    run('session-end', { ...base(d, id), reason: 'other' }, e);
  }
  const inbox = path.join(e.home, 'trail', 'Inbox');
  assert.deepEqual(fs.readdirSync(path.join(inbox, 'in-progress')).map(n => n.slice(-8)).sort(), ['aaaaaaaa', 'bbbbbbbb']);
  assert.equal(fs.readFileSync(path.join(inbox, '.trail-project'), 'utf8').trim(), 'inbox');
  assert.ok(fs.readFileSync(path.join(inbox, 'INDEX.md'), 'utf8').startsWith('# Trail — Inbox'));
  assert.equal(fs.existsSync(path.join(e.home, 'trail', path.basename(d1))), false);
});

test('git이 아니어도 .claude/trail.yaml이 있으면 독립 프로젝트', () => {
  const e = env(); const d = tmpDir();
  writeFile(path.join(d, '.claude/trail.yaml'), 'summary:\n  mode: manual\n');
  run('session-start', { ...base(d), source: 'startup' }, e);
  run('session-end', { ...base(d), reason: 'other' }, e);
  onlySession(e, d, 'in-progress');
  assert.equal(fs.existsSync(path.join(e.home, 'trail', 'Inbox')), false);
});

test('Inbox라는 이름의 git 저장소는 Inbox와 섞이지 않음', () => {
  const e = env();
  run('session-start', { ...base(tmpDir(), 'aaaaaaaa-1'), source: 'startup' }, e);
  run('stop', base(tmpDir(), 'aaaaaaaa-1'), e);
  const repo = path.join(tmpDir(), 'Inbox');
  fs.mkdirSync(repo);
  makeGitRepo(repo);
  run('session-start', { ...base(repo, 'cccccccc-1'), source: 'startup' }, e);
  run('stop', base(repo, 'cccccccc-1'), e);
  const dirs = fs.readdirSync(path.join(e.home, 'trail')).sort();
  assert.equal(dirs.length, 2);
  assert.ok(dirs[0] === 'Inbox' && /^Inbox-[0-9a-f]{4}$/.test(dirs[1]), dirs.join(','));
});

test('새 세션의 원문 머리글만으로는 밀린 요약으로 보지 않음', async () => {
  const e = env(); const repo = repoWithConfig('summary:\n  interval_minutes: 5\n');
  const log = path.join(e.home, 'claude.log');
  run('session-start', { ...base(repo), source: 'startup' }, e, { FAKE_CLAUDE_LOG: log });
  run('session-start', { ...base(repo, 'other000-1'), source: 'startup' }, e, { FAKE_CLAUDE_LOG: log });
  await sleep(500);
  assert.equal(fs.existsSync(log), false);
  assert.equal(stateOf(e).summary, null);
});

test('summary.mode manual이면 종료·시작 때도 자동 요약하지 않음', async () => {
  const e = env(); const repo = repoWithConfig('summary:\n  mode: manual\n');
  const log = path.join(e.home, 'claude.log');
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('stop', base(repo), e);
  run('session-end', { ...base(repo), reason: 'other' }, e, { FAKE_CLAUDE_LOG: log });
  run('session-start', { ...base(repo, 'other000-1'), source: 'startup' }, e, { FAKE_CLAUDE_LOG: log });
  await sleep(500);
  assert.equal(fs.existsSync(log), false);
});

test('대화 원본이 없는 세션(헤드리스 내부 세션)은 시작·응답·종료 모두 파일을 만들지 않음', () => {
  const e = env(); const repo = repoWithConfig();
  const none = path.join(e.home, 'none.jsonl');
  for (const h of ['session-start', 'prompt', 'stop', 'session-end']) run(h, { ...base(repo, ID, none), source: 'startup', reason: 'other' }, e);
  assert.equal(fs.existsSync(path.join(e.home, 'trail')), false);
});

test('대화 없이 메타 줄만 있는 원본도 파일을 만들지 않음', () => {
  const e = env(); const repo = repoWithConfig();
  const t = path.join(e.home, 'meta.jsonl');
  fs.writeFileSync(t, JSON.stringify({ type: 'attachment' }) + '\n' + JSON.stringify({ type: 'ai-title', aiTitle: 'x' }) + '\n');
  run('session-start', { ...base(repo, ID, t), source: 'startup' }, e);
  run('stop', base(repo, ID, t), e);
  assert.equal(fs.existsSync(path.join(e.home, 'trail')), false);
});

test('예전 원문 이름(…_원문.md)이 있는 세션에 대화가 이어지면 한 파일로 합쳐짐', () => {
  const e = env(); const repo = repoWithConfig();
  const t = copyFixture(e);
  run('session-start', { ...base(repo, ID, t), source: 'startup' }, e);
  run('stop', base(repo, ID, t), e);
  const dir = onlySession(e, repo, 'in-progress');
  fs.renameSync(raw(dir), path.join(dir, `${path.basename(dir)}_원문.md`));
  fs.appendFileSync(t, '\n' + JSON.stringify({ type: 'user', timestamp: '2026-11-10T05:40:00Z', message: { role: 'user', content: '이어진 질문' } }) + '\n');
  run('stop', base(repo, ID, t), e);
  const files = fs.readdirSync(dir).sort();
  assert.deepEqual(files, [`conversation_${dir.slice(-8)}.md`, `summary_${dir.slice(-8)}.md`]);
  const text = fs.readFileSync(raw(dir), 'utf8');
  assert.ok(text.startsWith('# 대화'));
  assert.ok(text.includes('로그인 버그') && text.includes('이어진 질문'));
});
