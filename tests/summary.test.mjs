import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPrompt, parseSummaryOutput, summarizeSession } from '../scripts/lib/summary.mjs';
import { newState, saveState, loadState } from '../scripts/lib/state.mjs';
import { ensureSessionFolder, sessionPath } from '../scripts/lib/store.mjs';
import { loadConfig, DEFAULT_TYPES } from '../scripts/lib/config.mjs';
import { appendEntry } from '../scripts/lib/entries.mjs';
import { parseDoc } from '../scripts/lib/frontmatter.mjs';
import { tmpDir, useDataDir, writeFile } from './helpers.mjs';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/bin');
process.env.PATH = `${bin}:${process.env.PATH}`;

let root;
beforeEach(() => {
  useDataDir();
  root = tmpDir();
  delete process.env.FAKE_CLAUDE_OUT;
  delete process.env.FAKE_CLAUDE_LOG;
});

function setup(yaml) {
  if (yaml) writeFile(path.join(root, '.claude/trail.yaml'), yaml);
  let s = newState({ sessionId: 'a1b2c3d4-0000', projectRoot: root, projectDir: tmpDir(), startedAt: '2026-11-10T14:30:00', transcriptPath: '' });
  s = ensureSessionFolder(s, loadConfig(root));
  fs.appendFileSync(sessionPath(s, 'transcript.md'), '### 사용자 · 14:30\n\n로그인 고쳐줘\n');
  saveState(s);
  return s;
}

const OUT = {
  title: '로그인 리다이렉트 수정', slug: 'fix-login-redirect', summary: '리다이렉트 경로를 하나로 합쳤다.',
  entries: {
    'rule-violation': [{ severity: 'high', ruleId: 'S-new', file: 'a.ts', content: '트레이스 누락', action: '수정' }],
    decision: [{ decision: 'A안', reason: '단순' }],
    unknown: [{ content: '무시' }],
  },
};

test('parseSummaryOutput: 앞뒤 잡음 속 JSON', () => {
  const r = parseSummaryOutput('here:\n```json\n' + JSON.stringify(OUT) + '\n```');
  assert.equal(r.title, OUT.title);
  assert.equal(r.slug, 'fix-login-redirect');
});

test('parseSummaryOutput: 잘못된 slug는 버림, JSON 아니면 null', () => {
  assert.equal(parseSummaryOutput(JSON.stringify({ ...OUT, slug: 'Fix Login!' })).slug, null);
  assert.equal(parseSummaryOutput(JSON.stringify({ ...OUT, slug: 'a-b-c-d-e-f' })).slug, null);
  assert.equal(parseSummaryOutput('not json'), null);
  assert.equal(parseSummaryOutput(JSON.stringify({ title: 1 })), null);
});

test('buildPrompt에 타입·증거가 들어가고 긴 transcript는 앞뒤만', () => {
  const s = { ...newState({ sessionId: 's', projectRoot: '/p', projectDir: '/t', startedAt: 'x', transcriptPath: '' }), evidence: [{ id: 'E7', at: 'x', value: 'https://github.com/o/r/pull/3' }] };
  const p = buildPrompt('앞'.repeat(10) + 'x'.repeat(100000) + '끝', s, DEFAULT_TYPES);
  assert.ok(p.length < 70000);
  assert.ok(p.includes('rule-violation') && p.includes('룰 위반'));
  assert.ok(p.includes('pull/3'));
  assert.ok(p.includes('앞') && p.includes('끝'));
});

test('정상 출력 → 제목·섹션·slug 폴더명, manual 항목 보존, 미등록 룰 표시', async () => {
  let s = setup('rules:\n  index: rules.yaml\n');
  writeFile(path.join(root, 'rules.yaml'), 'S-temporal: {}\n');
  appendEntry(sessionPath(s, 'summary.md'), '결정 사항', '- 직접 남긴 결정 (source: manual)');
  process.env.FAKE_CLAUDE_OUT = JSON.stringify(OUT);
  process.env.FAKE_CLAUDE_LOG = path.join(root, 'claude.log');
  assert.equal(await summarizeSession('a1b2c3d4-0000'), true);
  s = loadState('a1b2c3d4-0000');
  assert.equal(s.summary, 'done');
  assert.ok(s.folder.endsWith('2026-11-10_1430_a1b2c3d4_fix-login-redirect'));
  const doc = parseDoc(fs.readFileSync(sessionPath(s, 'summary.md'), 'utf8'));
  assert.equal(doc.data.summary, 'done');
  assert.ok(doc.body.includes('# 로그인 리다이렉트 수정\n'));
  assert.ok(doc.body.includes('## 요약\n\n리다이렉트 경로를 하나로 합쳤다.\n'));
  assert.ok(doc.body.includes('- [high] S-new · a.ts — 트레이스 누락 → 수정 (source: llm) [unregistered]'));
  assert.ok(doc.body.includes('- A안 · 단순 (source: llm)\n- 직접 남긴 결정 (source: manual)'));
  assert.ok(!doc.body.includes('무시'));
  assert.ok(!doc.body.includes('## 개선 내용'), '항목 없는 섹션은 쓰지 않음');
  assert.ok(!doc.body.includes('## 후속 작업'), '항목 없는 섹션은 쓰지 않음');
  assert.match(fs.readFileSync(process.env.FAKE_CLAUDE_LOG, 'utf8'), /-p --model claude-haiku-5-5 --no-session-persistence --tools {2}TRAIL_INTERNAL=1/);
});

test('JSON 아닌 출력 → summary failed, 본문 유지', async () => {
  let s = setup();
  const before = parseDoc(fs.readFileSync(sessionPath(s, 'summary.md'), 'utf8')).body;
  process.env.FAKE_CLAUDE_OUT = 'sorry';
  assert.equal(await summarizeSession('a1b2c3d4-0000'), false);
  s = loadState('a1b2c3d4-0000');
  assert.equal(s.summary, 'failed');
  assert.equal(parseDoc(fs.readFileSync(sessionPath(s, 'summary.md'), 'utf8')).body, before);
});

test('요약은 상태(status)를 바꾸지 않음', async () => {
  setup();
  process.env.FAKE_CLAUDE_OUT = JSON.stringify(OUT);
  await summarizeSession('a1b2c3d4-0000');
  assert.equal(loadState('a1b2c3d4-0000').status, 'closed');
});

test('없는 세션 → false', async () => {
  assert.equal(await summarizeSession('nope'), false);
});
