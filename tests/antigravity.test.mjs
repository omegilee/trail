import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { convertTranscript } from '../scripts/lib/transcript.mjs';
import { normalizeHookInput, antigravityResponse } from '../scripts/lib/hookio.mjs';
import { sessionIdFromTranscript, isAntigravityTranscript } from '../scripts/lib/importer.mjs';
import { questionTimes } from '../scripts/lib/retro/collect.mjs';
import { main } from '../scripts/cli.mjs';
import { loadState } from '../scripts/lib/state.mjs';
import { transcriptFilePath } from '../scripts/lib/store.mjs';
import { tmpDir, makeGitRepo, writeFile } from './helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(root, 'tests/fixtures/agy-transcript.jsonl');
const hhmm = iso => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const ID = 'agy00000-1111-2222-3333-444444444444';

/** Antigravity가 남기는 위치(brain/<ID>/.system_generated/logs/transcript.jsonl)에 기록을 둔다. */
function placeTranscript(home, id = ID) {
  const file = path.join(home, '.gemini/antigravity/brain', id, '.system_generated/logs/transcript.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(fixture, file);
  return file;
}

test('Antigravity 기록: 사용자 요청·응답·도구 줄 변환, 메타·시스템·결과·thinking·진행 표시 도구 제외', () => {
  const { markdown } = convertTranscript(fixture, 0);
  assert.ok(markdown.includes(`### 사용자 · ${hhmm('2026-12-07T03:59:52Z')}\n\n로그인 버그 고쳐줘\n`), markdown);
  assert.ok(markdown.includes(`### Antigravity · ${hhmm('2026-12-07T04:00:05Z')}\n\n테스트를 고쳤습니다.\n`));
  assert.ok(markdown.includes('- 🔧 run_command: npm test\n'));
  assert.ok(markdown.includes('- 🔧 read_file: /p/src/a.ts\n'));
  assert.ok(markdown.includes('- 🔧 ask_question\n'));
  for (const hidden of ['META-HIDDEN', 'SYSTEM-HIDDEN', 'THINK-HIDDEN', 'RESULT-HIDDEN', 'update_steps', 'echo done']) assert.ok(!markdown.includes(hidden), hidden);
});

test('Antigravity 훅 입력을 Claude Code 모양으로 바꾸고, 두 번째 이후 PreInvocation은 건너뜀', () => {
  const raw = { conversationId: ID, transcriptPath: '/t.jsonl', cwd: '', workspacePaths: ['/w'], hookEventName: 'PreInvocation', invocationNum: 0 };
  const a = normalizeHookInput(raw);
  assert.deepEqual([a.agent, a.event, a.skip, a.input.session_id, a.input.transcript_path, a.input.cwd], ['antigravity', 'PreInvocation', false, ID, '/t.jsonl', '/w']);
  assert.equal(normalizeHookInput({ ...raw, invocationNum: 2 }).skip, true);
  assert.equal(normalizeHookInput({ ...raw, workspacePaths: [] }).input.cwd, process.env.HOME, '워크스페이스 없으면 홈(Inbox)');
  const c = normalizeHookInput({ session_id: 'x', cwd: '/c' });
  assert.deepEqual([c.agent, c.input.session_id], ['claude', 'x']);
  assert.equal(normalizeHookInput({}).input, null);
  assert.deepEqual(antigravityResponse('Stop'), { decision: 'stop' });
  assert.deepEqual(antigravityResponse('SessionStart'), {});
});

test('대화 기록 경로에서 세션 ID: Claude Code는 파일 이름, Antigravity는 brain 아래 폴더 이름', () => {
  const agy = `/h/.gemini/antigravity/brain/${ID}/.system_generated/logs/transcript.jsonl`;
  assert.equal(sessionIdFromTranscript(agy), ID);
  assert.equal(sessionIdFromTranscript('/h/.claude/projects/-p/abc-123.jsonl'), 'abc-123');
  assert.equal(isAntigravityTranscript(agy), true);
  const cli = `/h/.gemini/antigravity-cli/brain/${ID}/.system_generated/logs/transcript_full.jsonl`;
  assert.equal(isAntigravityTranscript(cli), true, 'CLI 훅은 transcript_full.jsonl을 넘김');
  assert.equal(sessionIdFromTranscript(cli), ID);
  assert.equal(isAntigravityTranscript('/h/.claude/projects/-p/abc-123.jsonl'), false);
});

test('회고 질문 시각: Antigravity 기록의 사용자 요청만 센다', () => {
  const times = questionTimes(fixture);
  assert.deepEqual(times.map(t => t.toISOString()), ['2026-12-07T03:59:52.000Z']);
});

function hook(script, payload, vars, flag) {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', script), ...(flag ? [flag] : [])], {
    input: JSON.stringify(payload), env: vars, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return r;
}

test('[Antigravity 훅] 시작·질문·응답 완료로 기록을 만들고, 매번 응답 JSON(Stop은 decision)을 낸다', () => {
  const home = tmpDir('trail-home-');
  const repo = makeGitRepo();
  writeFile(path.join(repo, '.claude/trail.yaml'), 'summary:\n  mode: manual\n');
  const transcript = placeTranscript(home);
  const vars = { ...process.env, HOME: home, CLAUDE_PLUGIN_DATA: path.join(home, 'data'), TRAIL_INTERNAL: '' };
  const common = { conversationId: ID, transcriptPath: transcript, cwd: repo, workspacePaths: [repo], modelName: 'm', lastUserInput: '로그인 버그 고쳐줘' };

  let r = hook('hook-session-start.mjs', { ...common, hookEventName: 'SessionStart' }, vars, '--agy=SessionStart');
  assert.deepEqual(JSON.parse(r.stdout), {});
  r = hook('hook-prompt.mjs', { ...common, hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 0 }, vars, '--agy=PreInvocation');
  assert.deepEqual(JSON.parse(r.stdout), {});
  r = hook('hook-stop.mjs', { ...common, hookEventName: 'Stop', executionNum: 0, terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: false }, vars, '--agy=Stop');
  assert.deepEqual(JSON.parse(r.stdout), { decision: 'stop' });

  const dir = path.join(home, 'trail', path.basename(repo), 'in-progress');
  const [folder] = fs.readdirSync(dir);
  assert.match(folder, /_agy00000$/);
  const md = fs.readFileSync(path.join(dir, folder, 'conversation_agy00000.md'), 'utf8');
  assert.ok(md.includes('로그인 버그 고쳐줘') && md.includes('### Antigravity'));
});

test('[Antigravity 훅] 입력이 깨져도 exit 0과 응답 JSON', () => {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/hook-stop.mjs'), '--agy=Stop'], {
    input: 'not json', env: { ...process.env, CLAUDE_PLUGIN_DATA: tmpDir(), TRAIL_INTERNAL: '' }, encoding: 'utf8',
  });
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { decision: 'stop' });
});

test('Claude Code 훅은 stdout에 아무것도 쓰지 않음', () => {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/hook-prompt.mjs')], {
    input: JSON.stringify({ session_id: 'c-1', cwd: tmpDir() }), env: { ...process.env, CLAUDE_PLUGIN_DATA: tmpDir(), TRAIL_INTERNAL: '' }, encoding: 'utf8',
  });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('sync는 훅이 만든 Antigravity 세션의 늘어난 대화를 이어서 옮긴다', async () => {
  const home = tmpDir('trail-home-');
  const storage = tmpDir('store-');
  const repo = makeGitRepo();
  writeFile(path.join(repo, '.claude/trail.yaml'), `storage: ${storage}\nsummary:\n  mode: manual\n`);
  const transcript = placeTranscript(home);
  const data = tmpDir('trail-data-');
  const vars = { ...process.env, HOME: home, CLAUDE_PLUGIN_DATA: data, TRAIL_INTERNAL: '' };
  const common = { conversationId: ID, transcriptPath: transcript, cwd: repo, workspacePaths: [repo] };
  hook('hook-session-start.mjs', { ...common, hookEventName: 'SessionStart' }, vars, '--agy=SessionStart');
  hook('hook-stop.mjs', { ...common, hookEventName: 'Stop', fullyIdle: true }, vars, '--agy=Stop');
  fs.appendFileSync(transcript, JSON.stringify({ step_index: 5, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-12-07T04:10:00Z', content: '<USER_REQUEST>\n이어서 질문\n</USER_REQUEST>' }) + '\n');

  process.env.CLAUDE_PLUGIN_DATA = data;
  process.env.CLAUDE_CONFIG_DIR = tmpDir('claude-config-');
  delete process.env.TRAIL_SESSION_ID;
  const r = await main(['sync', '--no-summary'], repo);
  assert.equal(r.code, 0, r.out);
  const s = loadState(ID);
  const md = fs.readFileSync(transcriptFilePath(s), 'utf8');
  assert.ok(md.includes('이어서 질문'));
  assert.equal((md.match(/로그인 버그 고쳐줘/g) || []).length, 1);
});
