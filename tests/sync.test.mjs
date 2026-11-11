import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../scripts/cli.mjs';
import { loadState } from '../scripts/lib/state.mjs';
import { transcriptFilePath, summaryPath } from '../scripts/lib/store.mjs';
import { encodeProjectPath } from '../scripts/lib/importer.mjs';
import { tmpDir, useDataDir, writeFile, makeGitRepo } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
process.env.PATH = `${path.join(here, 'fixtures/bin')}:${process.env.PATH}`;

let repo, configDir, storage;
beforeEach(() => {
  useDataDir();
  configDir = tmpDir('claude-config-');
  process.env.CLAUDE_CONFIG_DIR = configDir;
  storage = tmpDir('store-');
  repo = makeGitRepo();
  writeFile(path.join(repo, '.claude/trail.yaml'), `storage: ${storage}\n`);
  process.env.FAKE_CLAUDE_OUT = JSON.stringify({ title: '가져온 세션', summary: '요약됨', entries: {} });
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.TRAIL_SESSION_ID;
});

const ago = days => new Date(Date.now() - days * 86_400_000).toISOString();

/** Claude Code가 남기는 형식의 대화 기록을 만든다. */
function writeTranscript(cwd, id, { days = 0, conversation = true } = {}) {
  const dir = path.join(configDir, 'projects', encodeProjectPath(cwd));
  fs.mkdirSync(dir, { recursive: true });
  const lines = [{ type: 'attachment', cwd, sessionId: id, timestamp: ago(days + 0.01) }];
  if (conversation) {
    lines.push({ type: 'user', cwd, sessionId: id, timestamp: ago(days + 0.005), message: { role: 'user', content: '빠진 세션 질문' } });
    lines.push({ type: 'assistant', cwd, sessionId: id, timestamp: ago(days), message: { role: 'assistant', content: [{ type: 'text', text: '빠진 세션 답변' }] } });
  }
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, lines.map(o => JSON.stringify(o)).join('\n') + '\n');
  return file;
}

test('encodeProjectPath는 Claude Code 폴더 이름 규칙(영숫자 외 -)', () => {
  assert.equal(encodeProjectPath('/Users/a/Desktop/project/book-scan'), '-Users-a-Desktop-project-book-scan');
  assert.equal(encodeProjectPath('/private/var/x.y_z'), '-private-var-x-y-z');
});

test('sync는 Trail에 없는 세션을 가져와 원문을 옮기고 요약한다', async () => {
  writeTranscript(repo, 'aaaaaaaa-1111');
  const r = await main(['sync'], repo);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /새로 가져온 세션 1개/);
  const s = loadState('aaaaaaaa-1111');
  assert.ok(s.folder);
  assert.ok(fs.readFileSync(transcriptFilePath(s), 'utf8').includes('빠진 세션 질문'));
  assert.equal(s.summary, 'done');
  assert.ok(fs.existsSync(path.join(s.projectDir, 'INDEX.md')));
});

test('대화가 없는 기록은 가져오지 않음', async () => {
  writeTranscript(repo, 'bbbbbbbb-1111', { conversation: false });
  const r = await main(['sync'], repo);
  assert.match(r.out, /새로 가져온 세션 0개/);
  assert.equal(loadState('bbbbbbbb-1111')?.folder ?? null, null);
});

test('마지막활동은 대화 기록의 마지막 시각, 오래된 세션은 시간 규칙으로 완료', async () => {
  writeTranscript(repo, 'cccccccc-1111', { days: 10 });
  await main(['sync', '--no-summary'], repo);
  const s = loadState('cccccccc-1111');
  assert.equal(s.status, 'done');
  assert.ok(s.folder.startsWith('done/'));
  assert.equal(s.lastActivity.slice(0, 10), ago(10).slice(0, 10));
});

test('--no-summary면 LLM을 부르지 않음', async () => {
  writeTranscript(repo, 'dddddddd-1111');
  process.env.FAKE_CLAUDE_LOG = path.join(storage, 'claude.log');
  const r = await main(['sync', '--no-summary'], repo);
  assert.equal(r.code, 0, r.out);
  assert.equal(fs.existsSync(process.env.FAKE_CLAUDE_LOG), false);
  assert.equal(loadState('dddddddd-1111').summary, null);
});

test('이미 있는 세션은 늘어난 대화만 이어서 옮김', async () => {
  const file = writeTranscript(repo, 'eeeeeeee-1111');
  await main(['sync', '--no-summary'], repo);
  fs.appendFileSync(file, JSON.stringify({ type: 'user', cwd: repo, timestamp: ago(0), message: { role: 'user', content: '이어진 질문' } }) + '\n');
  const r = await main(['sync', '--no-summary'], repo);
  assert.match(r.out, /새로 가져온 세션 0개/);
  const t = fs.readFileSync(transcriptFilePath(loadState('eeeeeeee-1111')), 'utf8');
  assert.equal((t.match(/빠진 세션 질문/g) || []).length, 1);
  assert.ok(t.includes('이어진 질문'));
});

test('기본은 현재 프로젝트만, --all이면 다른 프로젝트도', async () => {
  const other = makeGitRepo();
  writeFile(path.join(other, '.claude/trail.yaml'), `storage: ${storage}\n`);
  writeTranscript(other, 'ffffffff-1111');
  writeTranscript(repo, 'gggggggg-1111');
  let r = await main(['sync', '--no-summary'], repo);
  assert.match(r.out, /새로 가져온 세션 1개/);
  assert.equal(loadState('ffffffff-1111'), null);
  r = await main(['sync', '--all', '--no-summary'], repo);
  assert.match(r.out, /새로 가져온 세션 1개/);
  assert.ok(loadState('ffffffff-1111').folder);
});

test('--all은 Trail이 꺼진 프로젝트와 사라진 폴더의 기록은 건너뜀', async () => {
  const off = makeGitRepo();
  writeFile(path.join(off, '.claude/trail.yaml'), 'enabled: false\n');
  writeTranscript(off, 'hhhhhhhh-1111');
  writeTranscript(path.join(tmpDir(), 'gone'), 'iiiiiiii-1111');
  const r = await main(['sync', '--all', '--no-summary'], repo);
  assert.equal(r.code, 0, r.out);
  assert.equal(loadState('hhhhhhhh-1111'), null);
  assert.equal(loadState('iiiiiiii-1111'), null);
});

test('[실사용] 한 세션의 쓰기 오류가 동기화 전체를 멈추지 않음', async () => {
  writeTranscript(repo, 'jjjjjjjj-1111');
  const bad = writeTranscript(repo, 'kkkkkkkk-1111');
  // 기록 위치가 쓸 수 없는 곳(예전 저장 경로)을 가리키는 세션
  await main(['sync', '--no-summary'], repo);
  const { saveState } = await import('../scripts/lib/state.mjs');
  const s = loadState('kkkkkkkk-1111');
  const locked = path.join(tmpDir(), 'locked');
  fs.mkdirSync(path.join(locked, s.folder), { recursive: true });
  fs.chmodSync(path.join(locked, s.folder), 0o500);
  saveState({ ...s, projectDir: locked });
  fs.appendFileSync(bad, JSON.stringify({ type: 'user', cwd: repo, timestamp: ago(0), message: { role: 'user', content: '추가' } }) + '\n');
  writeTranscript(repo, 'llllllll-1111');
  const r = await main(['sync', '--no-summary'], repo);
  fs.chmodSync(path.join(locked, s.folder), 0o700);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /새로 가져온 세션 1개/);
  assert.match(r.out, /오류로 건너뛴 세션 1개/);
  assert.ok(loadState('llllllll-1111').folder);
});

test('[실사용] 기록이 없는 프로젝트에서 CLI를 실행해도 저장소에 폴더를 만들지 않음', async () => {
  const empty = makeGitRepo();
  writeFile(path.join(empty, '.claude/trail.yaml'), `storage: ${storage}\n`);
  await main(['sync', '--no-summary'], empty);
  await main(['status', '완료'], empty);
  assert.deepEqual(fs.readdirSync(storage), []);
});
