import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickEngine, unwrapAgyOutput, sessionAgent, callerAgent, runLLM, llmWorkDir } from '../scripts/lib/llm.mjs';
import { normalizeHookInput } from '../scripts/lib/hookio.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';
import { newState, saveState, loadState } from '../scripts/lib/state.mjs';
import { ensureSessionFolder, transcriptFilePath } from '../scripts/lib/store.mjs';
import { summarizeSession } from '../scripts/lib/summary.mjs';
import { tmpDir, useDataDir, writeFile, makeGitRepo } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeBin = path.join(here, 'fixtures/bin');
const OUT = JSON.stringify({ title: 'agy 요약', summary: '요약됨', entries: {} });

beforeEach(() => {
  useDataDir();
  process.env.PATH = `${fakeBin}:${process.env.PATH}`;
  for (const k of ['FAKE_AGY_LOG', 'FAKE_AGY_RAW', 'FAKE_CLAUDE_LOG', 'TRAIL_AGENT']) delete process.env[k];
  process.env.FAKE_AGY_OUT = OUT;
  process.env.FAKE_CLAUDE_OUT = JSON.stringify({ title: 'claude 요약', summary: '요약됨', entries: {} });
});

const has = (...names) => n => (names.includes(n) ? `/bin/${n}` : null);

test('pickEngine: auto는 세션 쪽 CLI 먼저, 없으면 다른 쪽, 지정하면 그것만', () => {
  assert.deepEqual(pickEngine('auto', 'antigravity', has('agy', 'claude')), { engine: 'antigravity', bin: '/bin/agy' });
  assert.deepEqual(pickEngine('auto', 'claude', has('agy', 'claude')), { engine: 'claude', bin: '/bin/claude' });
  assert.deepEqual(pickEngine('auto', 'antigravity', has('claude')), { engine: 'claude', bin: '/bin/claude' });
  assert.deepEqual(pickEngine('auto', 'claude', has('agy')), { engine: 'antigravity', bin: '/bin/agy' });
  assert.deepEqual(pickEngine('claude', 'antigravity', has('agy')), { engine: 'claude', bin: null });
  assert.deepEqual(pickEngine('antigravity', 'claude', has('agy', 'claude')), { engine: 'antigravity', bin: '/bin/agy' });
});

test('unwrapAgyOutput: json 봉투의 response, 실패 상태·모르는 형식은 error', () => {
  assert.deepEqual(unwrapAgyOutput(JSON.stringify({ conversation_id: 'c1', status: 'SUCCESS', response: '{"a":1}' })), { text: '{"a":1}', conversationId: 'c1' });
  assert.match(unwrapAgyOutput(JSON.stringify({ status: 'ERROR', response: '', error: 'authentication required' })).error, /authentication required/);
  assert.ok(unwrapAgyOutput('plain text').error);
  assert.deepEqual(unwrapAgyOutput('log line\n' + JSON.stringify({ status: 'success', response: 'x' })), { text: 'x', conversationId: null });
});

test('sessionAgent·callerAgent', () => {
  assert.equal(sessionAgent({ agent: 'antigravity' }), 'antigravity');
  assert.equal(sessionAgent({ transcriptPath: '/h/.gemini/antigravity/brain/x/.system_generated/logs/transcript.jsonl' }), 'antigravity');
  assert.equal(sessionAgent({ transcriptPath: '/h/.claude/projects/p/x.jsonl' }), 'claude');
  assert.equal(callerAgent({ TRAIL_AGENT: 'antigravity' }), 'antigravity');
  assert.equal(callerAgent({}), 'claude');
});

test('runLLM(antigravity): 빈 작업 폴더에서 TRAIL_INTERNAL=1로 agy -p json 실행, 모델 지정', async () => {
  const log = path.join(tmpDir(), 'agy.log');
  process.env.FAKE_AGY_LOG = log;
  const out = await runLLM('프롬프트', { engine: 'antigravity', antigravityModel: 'gemini-3.8-flash-medium' });
  assert.equal(out, OUT);
  const line = fs.readFileSync(log, 'utf8');
  assert.match(line, /--output-format json/);
  assert.match(line, /--disable-slash-commands/);
  assert.match(fs.readFileSync(log, 'utf8'), /^conversations clean --yes 11111111-2222/m, 'Trail이 만든 대화를 지움');
  assert.match(line, /--model gemini-3\.8-flash-medium/);
  assert.ok(line.includes(`CWD=${fs.realpathSync(llmWorkDir())}`), line);
  assert.match(line, /TRAIL_INTERNAL=1/);
});

test('runLLM(antigravity): 실패 상태면 null과 trail.log 기록', async () => {
  process.env.FAKE_AGY_RAW = JSON.stringify({ status: 'ERROR', response: '', error: 'authentication required' });
  assert.equal(await runLLM('p', { engine: 'antigravity' }), null);
  const logFile = path.join(process.env.CLAUDE_PLUGIN_DATA, 'trail.log');
  assert.match(fs.readFileSync(logFile, 'utf8'), /authentication required/);
});

test('Antigravity 세션 요약은 agy로, Claude Code 세션 요약은 claude로', async () => {
  const repo = makeGitRepo();
  writeFile(path.join(repo, '.claude/trail.yaml'), `storage: ${tmpDir('store-')}\nsummary:\n  mode: manual\n`);
  const config = loadConfig(repo);
  const agyLog = path.join(tmpDir(), 'agy.log');
  const claudeLog = path.join(tmpDir(), 'claude.log');
  process.env.FAKE_AGY_LOG = agyLog;
  process.env.FAKE_CLAUDE_LOG = claudeLog;
  for (const [id, agent] of [['agyagy00-1', 'antigravity'], ['clclcl00-1', 'claude']]) {
    let s = newState({ sessionId: id, projectRoot: repo, projectDir: path.join(config.storage, 'p'), startedAt: '2026-12-07T10:00:00', transcriptPath: '', agent });
    s = ensureSessionFolder(s, config);
    fs.appendFileSync(transcriptFilePath(s), '### 사용자 · 10:00\n\n질문\n');
    saveState(s);
    assert.equal(await summarizeSession(id), true);
  }
  assert.equal(loadState('agyagy00-1').title, 'agy 요약');
  assert.equal(loadState('clclcl00-1').title, 'claude 요약');
  assert.equal(fs.readFileSync(agyLog, 'utf8').trim().split('\n').filter(l => l.includes('--output-format')).length, 1);
  assert.equal(fs.readFileSync(claudeLog, 'utf8').trim().split('\n').length, 1);
});

test('config: summary.engine·antigravity_model, retro는 summary 값을 물려받음', () => {
  const repo = tmpDir();
  writeFile(path.join(repo, '.claude/trail.yaml'), 'summary:\n  engine: antigravity\n  antigravity_model: m1\nretro:\n  antigravity_model: m2\n');
  const c = loadConfig(repo);
  assert.deepEqual([c.summary.engine, c.summary.antigravityModel, c.retro.engine, c.retro.antigravityModel], ['antigravity', 'm1', 'antigravity', 'm2']);
  const d = loadConfig(tmpDir());
  assert.deepEqual([d.summary.engine, d.summary.antigravityModel, d.retro.engine, d.retro.antigravityModel], ['auto', 'gemini-4-neon-low', 'auto', 'gemini-4-neon-low']);
  writeFile(path.join(repo, '.claude/trail.yaml'), 'summary:\n  engine: gpt\n');
  assert.equal(loadConfig(repo).summary.engine, 'auto', '모르는 값은 무시');
});

test('Trail이 띄운 agy -p 실행(작업 폴더 llm-workdir)의 훅은 기록하지 않음', () => {
  const r = normalizeHookInput({ conversationId: 'x', cwd: llmWorkDir(), hookEventName: 'SessionStart' });
  assert.equal(r.skip, true);
  assert.equal(normalizeHookInput({ conversationId: 'x', cwd: '/repo', hookEventName: 'SessionStart' }).skip, false);
});
