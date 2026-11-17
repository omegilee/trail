import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIncrementalPrompt, buildFullPrompt, parseSummaryOutput, summarizeSession, hasPending } from '../scripts/lib/summary.mjs';
import { newState, saveState, loadState } from '../scripts/lib/state.mjs';
import { ensureSessionFolder, summaryPath, transcriptFilePath } from '../scripts/lib/store.mjs';
import { loadConfig, DEFAULT_TYPES } from '../scripts/lib/config.mjs';
import { appendEntry } from '../scripts/lib/entries.mjs';
import { parseDoc } from '../scripts/lib/frontmatter.mjs';
import { tmpDir, useDataDir, writeFile } from './helpers.mjs';
import { dataDir } from '../scripts/lib/paths.mjs';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/bin');
process.env.PATH = `${bin}:${process.env.PATH}`;

let root;
beforeEach(() => {
  useDataDir();
  root = tmpDir();
  delete process.env.FAKE_CLAUDE_OUT;
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.FAKE_CLAUDE_STDIN;
  delete process.env.FAKE_CLAUDE_EXIT;
});

function setup(yaml) {
  if (yaml) writeFile(path.join(root, '.claude/trail.yaml'), yaml);
  let s = newState({ sessionId: 'a1b2c3d4-0000', projectRoot: root, projectDir: tmpDir(), startedAt: '2026-11-10T14:30:00', transcriptPath: '' });
  s = ensureSessionFolder(s, loadConfig(root));
  fs.appendFileSync(transcriptFilePath(s), '### 사용자 · 14:30\n\n로그인 고쳐줘\n');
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

test('buildFullPrompt에 타입 정의가 들어가고 긴 원문은 앞뒤만', () => {
  const p = buildFullPrompt('앞'.repeat(10) + 'x'.repeat(100000) + '끝', DEFAULT_TYPES);
  assert.ok(p.length < 70000);
  assert.ok(p.includes('rule-violation') && p.includes('룰 위반'));
  assert.ok(p.includes('앞') && p.includes('끝'));
});

test('buildIncrementalPrompt: 이전 요약·기존 항목·새 원문만, 새 원문이 길면 앞뒤만', () => {
  const p = buildIncrementalPrompt({
    previousSummary: '이전 요약 문단', existingItems: { '결정 사항': ['- A안 (source: llm)'] },
    newTranscript: '새시작' + 'y'.repeat(100000) + '새끝', types: DEFAULT_TYPES,
  });
  assert.ok(p.includes('이전 요약 문단'));
  assert.ok(p.includes('- A안 (source: llm)'));
  assert.ok(p.includes('새시작') && p.includes('새끝'));
  assert.ok(p.length < 72000);
  assert.ok(p.includes('기존 항목을 빼지 말 것'));
});

test('정상 출력 → 제목·섹션·slug 폴더명, manual 항목 보존, 미등록 룰 표시', async () => {
  let s = setup('rules:\n  index: rules.yaml\n');
  writeFile(path.join(root, 'rules.yaml'), 'S-temporal: {}\n');
  appendEntry(summaryPath(s), '결정 사항', '- 직접 남긴 결정 (source: manual)');
  process.env.FAKE_CLAUDE_OUT = JSON.stringify(OUT);
  process.env.FAKE_CLAUDE_LOG = path.join(root, 'claude.log');
  assert.equal(await summarizeSession('a1b2c3d4-0000'), true);
  s = loadState('a1b2c3d4-0000');
  assert.equal(s.summary, 'done');
  assert.equal(path.basename(s.folder), '2026-11-10_1430_로그인 리다이렉트 수정_a1b2c3d4', '세션 제목이 없으면 요약 제목으로 이름을 정함');
  const doc = parseDoc(fs.readFileSync(summaryPath(s), 'utf8'));
  assert.equal(doc.data.요약, '완료');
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
  const before = parseDoc(fs.readFileSync(summaryPath(s), 'utf8')).body;
  process.env.FAKE_CLAUDE_OUT = 'sorry';
  assert.equal(await summarizeSession('a1b2c3d4-0000'), false);
  s = loadState('a1b2c3d4-0000');
  assert.equal(s.summary, 'failed');
  assert.equal(parseDoc(fs.readFileSync(summaryPath(s), 'utf8')).body, before);
});

test('요약은 상태(status)를 바꾸지 않음', async () => {
  setup();
  process.env.FAKE_CLAUDE_OUT = JSON.stringify(OUT);
  await summarizeSession('a1b2c3d4-0000');
  assert.equal(loadState('a1b2c3d4-0000').status, 'in-progress');
});

test('없는 세션 → false', async () => {
  assert.equal(await summarizeSession('nope'), false);
});

const OUT2 = {
  title: '로그인 리다이렉트 수정', summary: '리다이렉트를 합치고 테스트를 추가했다.',
  entries: { decision: [{ decision: 'A안', reason: '단순' }], 'follow-up': [{ task: '문서화' }] },
};

test('증분: 2회차에는 이전 요약과 새 원문만 보내고, 반영 위치를 원문 끝으로 옮김', async () => {
  let s = setup();
  process.env.FAKE_CLAUDE_OUT = JSON.stringify(OUT);
  process.env.FAKE_CLAUDE_STDIN = path.join(root, 'stdin.log');
  assert.equal(await summarizeSession('a1b2c3d4-0000'), true);
  s = loadState('a1b2c3d4-0000');
  assert.equal(s.summarizedMdBytes, fs.statSync(transcriptFilePath(s)).size);
  assert.ok(s.summaryAt);
  assert.equal(hasPending(s), false);

  fs.appendFileSync(transcriptFilePath(s), '### 사용자 · 14:40\n\n테스트도 추가해\n');
  assert.equal(hasPending(loadState('a1b2c3d4-0000')), true);
  process.env.FAKE_CLAUDE_OUT = JSON.stringify(OUT2);
  assert.equal(await summarizeSession('a1b2c3d4-0000'), true);
  const second = fs.readFileSync(process.env.FAKE_CLAUDE_STDIN, 'utf8').split('=====CALL=====')[1];
  assert.ok(second.includes('테스트도 추가해'));
  assert.ok(!second.includes('로그인 고쳐줘'), '이미 반영된 원문은 보내지 않음');
  assert.ok(second.includes('리다이렉트 경로를 하나로 합쳤다.'), '이전 요약 문단 포함');
  assert.ok(second.includes('- A안 · 단순 (source: llm)'), '기존 LLM 항목 포함');
  s = loadState('a1b2c3d4-0000');
  assert.equal(hasPending(s), false);
  const body = parseDoc(fs.readFileSync(summaryPath(s), 'utf8')).body;
  assert.ok(body.includes('리다이렉트를 합치고 테스트를 추가했다.'));
  assert.ok(body.includes('## 후속 작업\n\n- 문서화 (source: llm)'));
  assert.ok(body.includes('## 룰 위반'), '결과에 없는 섹션의 기존 LLM 항목은 유지(리뷰 I4)');
});

test('새 원문이 없으면 LLM을 부르지 않고 true', async () => {
  setup();
  process.env.FAKE_CLAUDE_OUT = JSON.stringify(OUT);
  await summarizeSession('a1b2c3d4-0000');
  process.env.FAKE_CLAUDE_LOG = path.join(root, 'claude.log');
  assert.equal(await summarizeSession('a1b2c3d4-0000'), true);
  assert.equal(fs.existsSync(process.env.FAKE_CLAUDE_LOG), false);
});

test('실패하면 summarizedMdBytes 유지, 요약: 실패, 다음에 같은 구간 포함', async () => {
  setup();
  process.env.FAKE_CLAUDE_OUT = 'nope';
  assert.equal(await summarizeSession('a1b2c3d4-0000'), false);
  const s = loadState('a1b2c3d4-0000');
  assert.deepEqual([s.summary, s.summarizedMdBytes], ['failed', Buffer.byteLength('# 대화\n\n')]);
  assert.equal(hasPending(s), true);
});

test('full 모드는 이미 반영된 원문도 전부 보냄', async () => {
  setup();
  process.env.FAKE_CLAUDE_OUT = JSON.stringify(OUT);
  await summarizeSession('a1b2c3d4-0000');
  process.env.FAKE_CLAUDE_STDIN = path.join(root, 'stdin.log');
  await summarizeSession('a1b2c3d4-0000', { full: true });
  assert.ok(fs.readFileSync(process.env.FAKE_CLAUDE_STDIN, 'utf8').includes('로그인 고쳐줘'));
});

test('[e2e] 프롬프트가 빈 필드는 생략하라고 지시', () => {
  for (const p of [buildFullPrompt('x', DEFAULT_TYPES), buildIncrementalPrompt({ previousSummary: '', existingItems: {}, newTranscript: 'x', types: DEFAULT_TYPES })]) {
    assert.ok(p.includes('값이 없는 필드는 넣지 말 것'));
  }
});

test('[e2e] "대화에 언급되지 않음" 같은 채움 값은 항목에서 뺌', async () => {
  const s = setup();
  process.env.FAKE_CLAUDE_OUT = JSON.stringify({ title: 't', summary: 's', entries: {
    decision: [{ decision: '로그 형식은 JSON', alternatives: '대화에 언급되지 않음', reason: '대화에 명시된 이유 없음' }],
    'follow-up': [{ task: '로그 회전 정책 문서화', priority: '없음', issue: 'N/A' }],
  } });
  await summarizeSession('a1b2c3d4-0000');
  const body = parseDoc(fs.readFileSync(summaryPath(loadState('a1b2c3d4-0000')), 'utf8')).body;
  assert.ok(body.includes('- 로그 형식은 JSON (source: llm)'));
  assert.ok(body.includes('- 로그 회전 정책 문서화 (source: llm)'));
});

test('프롬프트에 작성 지침(결론 먼저·사실/해석 구분·표·출처)이 들어감', () => {
  for (const p of [buildFullPrompt('x', DEFAULT_TYPES), buildIncrementalPrompt({ previousSummary: '', existingItems: {}, newTranscript: 'x', types: DEFAULT_TYPES })]) {
    assert.ok(p.includes('작성 지침'));
    assert.ok(p.includes('summary 첫 줄은 결론이다'));
    assert.ok(p.includes('"해석:"으로 표시'));
    assert.ok(p.includes('마크다운 표'));
    assert.ok(p.includes('대화에 없는 링크는 만들지 않는다'));
    assert.ok(p.includes('줄바꿈은 \\n'));
  }
});

const trailLog = () => fs.readFileSync(path.join(dataDir(), 'trail.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l));

test('claude 실행 실패 → summary failed, 실패 이유(출력 포함)를 trail.log에 기록', async () => {
  setup();
  process.env.FAKE_CLAUDE_OUT = 'Failed to authenticate: login expired';
  process.env.FAKE_CLAUDE_EXIT = '1';
  assert.equal(await summarizeSession('a1b2c3d4-0000'), false);
  assert.equal(loadState('a1b2c3d4-0000').summary, 'failed');
  const [e] = trailLog();
  assert.equal(e.where, 'claude');
  assert.match(e.error, /claude -p --model claude-haiku-5-5 실패: 종료 코드 1\nFailed to authenticate: login expired/);
});

test('형식에 맞지 않는 출력 → 출력 앞부분을 trail.log에 기록', async () => {
  setup();
  process.env.FAKE_CLAUDE_OUT = 'sorry';
  await summarizeSession('a1b2c3d4-0000');
  const [e] = trailLog();
  assert.equal(e.where, 'summary');
  assert.match(e.error, /세션 a1b2c3d4-0000 요약 출력이 형식에 맞지 않음: sorry/);
});
