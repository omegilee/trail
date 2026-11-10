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

function env() {
  const home = tmpDir('trail-home-');
  return {
    home,
    vars: { ...process.env, HOME: home, CLAUDE_PLUGIN_DATA: path.join(home, 'data'), PATH: `${root}/tests/fixtures/bin:${process.env.PATH}`, TRAIL_INTERNAL: '' },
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

const base = (repo, id = 'a1b2c3d4-0000') => ({ session_id: id, transcript_path: fixture, cwd: repo });
const projectDir = (e, repo) => path.join(e.home, 'trail', path.basename(repo));
function onlySession(e, repo, status) {
  const dir = path.join(projectDir(e, repo), status);
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  assert.equal(names.length, 1, `${status}: ${names}`);
  return path.join(dir, names[0]);
}
const sum = dir => path.join(dir, `${path.basename(dir)}.md`);
const raw = dir => path.join(dir, `${path.basename(dir)}_원문.md`);
const fm = dir => parseDoc(fs.readFileSync(sum(dir), 'utf8')).data;

test('startup → closed 폴더에 summary·transcript 생성', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), hook_event_name: 'SessionStart', source: 'startup' }, e);
  const dir = onlySession(e, repo, 'closed');
  assert.equal(path.basename(dir), '제목 없음_a1b2c3d4');
  assert.equal(fm(dir).세션, '진행중');
  assert.ok(fs.existsSync(raw(dir)));
  assert.ok(fs.existsSync(path.join(projectDir(e, repo), 'INDEX.md')));
});

test('startup → CLAUDE_ENV_FILE에 데이터 폴더와 세션 ID를 내보냄', () => {
  const e = env(); const repo = repoWithConfig();
  const envFile = path.join(e.home, 'env.sh');
  run('session-start', { ...base(repo), source: 'startup' }, e, { CLAUDE_ENV_FILE: envFile });
  const text = fs.readFileSync(envFile, 'utf8');
  assert.ok(text.includes(`export TRAIL_DATA_DIR='${e.vars.CLAUDE_PLUGIN_DATA}'`));
  assert.ok(text.includes("export TRAIL_SESSION_ID='a1b2c3d4-0000'"));
});

test('기존 기능 브랜치에서 시작하면 work.branch만 채우고 closed 유지', () => {
  const e = env(); const repo = repoWithConfig();
  spawnSync('git', ['switch', '-qc', 'feat/5-x'], { cwd: repo });
  run('session-start', { ...base(repo), source: 'startup' }, e);
  const data = fm(onlySession(e, repo, 'closed'));
  assert.deepEqual([data.브랜치, data.이슈], [['feat/5-x'], ['#5']]);
});

test('브랜치 생성 → in-progress로 이동, PR 생성 → pr-open과 INDEX에 #34', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('post-tool', { ...base(repo), tool_name: 'Bash', tool_input: { command: 'git switch -c fix/12-login' }, tool_response: { stdout: '', stderr: '' } }, e);
  assert.equal(fm(onlySession(e, repo, 'in-progress')).단계, '브랜치');
  run('post-tool', { ...base(repo), tool_name: 'Bash', tool_input: { command: 'gh pr create --fill' }, tool_response: { stdout: 'https://github.com/o/r/pull/34\n' } }, e);
  assert.equal(fm(onlySession(e, repo, 'in-progress')).단계, 'PR 열림');
  assert.ok(fs.readFileSync(path.join(projectDir(e, repo), 'INDEX.md'), 'utf8').includes('#34'));
});

test('Bash가 아닌 도구와 증거 없는 명령은 폴더를 옮기지 않음', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('post-tool', { ...base(repo), tool_name: 'Read', tool_input: { file_path: 'x' }, tool_response: {} }, e);
  run('post-tool', { ...base(repo), tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: { stdout: 'ok' } }, e);
  onlySession(e, repo, 'closed');
});

test('stop → transcript.md에 내용 추가, 두 번 실행해도 중복 없음', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('stop', { ...base(repo), hook_event_name: 'Stop', stop_hook_active: false }, e);
  run('stop', { ...base(repo), hook_event_name: 'Stop', stop_hook_active: false }, e);
  const t = fs.readFileSync(raw(onlySession(e, repo, 'closed')), 'utf8');
  assert.equal((t.match(/로그인 버그 고쳐줘/g) || []).length, 1);
});

test('end → session ended, reason 기록, manual이면 summary null', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('session-end', { ...base(repo), hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' }, e);
  const data = fm(onlySession(e, repo, 'closed'));
  assert.deepEqual([data.세션, data.종료사유, data.요약], ['종료됨', 'prompt_input_exit', null]);
  assert.ok(fs.readFileSync(raw(onlySession(e, repo, 'closed')), 'utf8').includes('로그인 버그'));
});

test('end → 커밋하지 않은 변경 수 기록', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e);
  writeFile(path.join(repo, 'new.txt'), 'x');
  run('session-end', { ...base(repo), reason: 'other' }, e);
  assert.equal(fm(onlySession(e, repo, 'closed')).미커밋, 2); // new.txt + .claude/
});

test('end → summary auto면 pending으로 표시하고 요약 프로세스를 띄움', async () => {
  const e = env(); const repo = repoWithConfig('summary:\n  mode: auto\n');
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('session-end', { ...base(repo), reason: 'other' }, e, { TRAIL_SUMMARIZE_DRY: '1' });
  const s = JSON.parse(fs.readFileSync(path.join(e.vars.CLAUDE_PLUGIN_DATA, 'sessions/a1b2c3d4-0000.json'), 'utf8'));
  assert.equal(s.summary, 'pending');
  const log = path.join(e.vars.CLAUDE_PLUGIN_DATA, 'summarize-dry.log');
  for (let i = 0; i < 60 && !fs.existsSync(log); i++) await new Promise(r => setTimeout(r, 50));
  const spawned = fs.readFileSync(log, 'utf8');
  assert.ok(spawned.includes('a1b2c3d4-0000 TRAIL_INTERNAL=1'));
});

test('resume → 같은 폴더, session active', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e);
  const first = onlySession(e, repo, 'closed');
  run('session-end', { ...base(repo), reason: 'other' }, e);
  run('session-start', { ...base(repo), source: 'resume' }, e);
  assert.equal(onlySession(e, repo, 'closed'), first);
  assert.deepEqual([fm(first).세션, fm(first).종료사유], ['진행중', null]);
});

test('30분 넘게 끝나지 않은 다른 세션은 interrupted', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo, 'old00000-1'), source: 'startup' }, e);
  const stateFile = path.join(e.vars.CLAUDE_PLUGIN_DATA, 'sessions/old00000-1.json');
  const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  s.lastActivity = '2000-01-01T00:00:00';
  fs.writeFileSync(stateFile, JSON.stringify(s));
  run('session-start', { ...base(repo, 'new00000-1'), source: 'startup' }, e);
  const dir = fs.readdirSync(path.join(projectDir(e, repo), 'closed')).find(n => n.includes('old00000'));
  assert.equal(fm(path.join(projectDir(e, repo), 'closed', dir)).세션, '중단됨');
});

test('[리뷰] 새 세션 시작 시 refresh가 다른 진행중 세션의 머지를 반영', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo, 'old00000-1'), source: 'startup' }, e);
  run('post-tool', { ...base(repo, 'old00000-1'), tool_name: 'Bash', tool_input: { command: 'gh pr create' }, tool_response: { stdout: 'https://github.com/o/r/pull/9' } }, e);
  run('refresh', { ...base(repo, 'new00000-1'), source: 'startup' }, e, { FAKE_GH_STATE: JSON.stringify({ 9: 'MERGED' }) });
  onlySession(e, repo, 'done');
});

test('[리뷰] resume 후 종료하면 요약을 다시 만듦', () => {
  const e = env(); const repo = repoWithConfig('summary:\n  mode: auto\n');
  const sf = path.join(e.vars.CLAUDE_PLUGIN_DATA, 'sessions/a1b2c3d4-0000.json');
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('session-end', { ...base(repo), reason: 'other' }, e, { TRAIL_SUMMARIZE_DRY: '1' });
  fs.writeFileSync(sf, JSON.stringify({ ...JSON.parse(fs.readFileSync(sf, 'utf8')), summary: 'done' }));
  run('session-start', { ...base(repo), source: 'resume' }, e);
  run('session-end', { ...base(repo), reason: 'other' }, e, { TRAIL_SUMMARIZE_DRY: '1' });
  assert.equal(JSON.parse(fs.readFileSync(sf, 'utf8')).summary, 'pending');
});

test('[리뷰] interrupted로 표시된 세션이 다시 활동하면 active로 복귀', () => {
  const e = env(); const repo = repoWithConfig();
  const sf = path.join(e.vars.CLAUDE_PLUGIN_DATA, 'sessions/a1b2c3d4-0000.json');
  run('session-start', { ...base(repo), source: 'startup' }, e);
  fs.writeFileSync(sf, JSON.stringify({ ...JSON.parse(fs.readFileSync(sf, 'utf8')), session: 'interrupted' }));
  run('stop', { ...base(repo) }, e);
  assert.equal(fm(onlySession(e, repo, 'closed')).세션, '진행중');
  fs.writeFileSync(sf, JSON.stringify({ ...JSON.parse(fs.readFileSync(sf, 'utf8')), session: 'interrupted' }));
  run('post-tool', { ...base(repo), tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: '' } }, e);
  assert.equal(JSON.parse(fs.readFileSync(sf, 'utf8')).session, 'active');
});

test('TRAIL_INTERNAL=1이면 아무 파일도 만들지 않음', () => {
  const e = env(); const repo = repoWithConfig();
  run('session-start', { ...base(repo), source: 'startup' }, e, { TRAIL_INTERNAL: '1' });
  assert.equal(fs.existsSync(path.join(e.home, 'trail')), false);
});

test('enabled:false 프로젝트는 아무 파일도 만들지 않음', () => {
  const e = env(); const repo = repoWithConfig('enabled: false\n');
  run('session-start', { ...base(repo), source: 'startup' }, e);
  run('post-tool', { ...base(repo), tool_name: 'Bash', tool_input: { command: 'git switch -c a' }, tool_response: { stdout: '' } }, e);
  assert.equal(fs.existsSync(path.join(e.home, 'trail')), false);
});

test('깨진 stdin이어도 exit 0', () => {
  const e = env();
  for (const h of ['session-start', 'post-tool', 'stop', 'session-end', 'refresh']) run(h, '{not json', e);
});

test('git 저장소가 아닌 cwd에서도 동작', () => {
  const e = env(); const d = tmpDir();
  run('session-start', { ...base(d), source: 'startup' }, e);
  run('session-end', { ...base(d), reason: 'other' }, e);
  onlySession(e, d, 'closed');
});

test('세션 제목이 생기면 폴더·파일 이름이 제목_세션ID로 바뀜', () => {
  const e = env(); const repo = repoWithConfig();
  const t = path.join(e.home, 't.jsonl');
  fs.copyFileSync(fixture, t);
  run('session-start', { ...base(repo), transcript_path: t, source: 'startup' }, e);
  fs.appendFileSync(t, '\n' + JSON.stringify({ type: 'custom-title', customTitle: '내용 확인', sessionId: 'a1b2c3d4-0000' }) + '\n');
  run('stop', { ...base(repo), transcript_path: t }, e);
  const dir = onlySession(e, repo, 'closed');
  assert.equal(path.basename(dir), '내용 확인_a1b2c3d4');
  assert.ok(fs.readFileSync(raw(dir), 'utf8').includes('로그인 버그'));
  assert.ok(fs.readFileSync(path.join(projectDir(e, repo), 'INDEX.md'), 'utf8') !== null);
});
