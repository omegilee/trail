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
  const s = loadState('kkkkkkkk-1111');
  // 원문 문서에 쓸 수 없게 만듦(권한 문제 재현)
  const target = transcriptFilePath(s);
  fs.chmodSync(target, 0o400);
  fs.appendFileSync(bad, JSON.stringify({ type: 'user', cwd: repo, timestamp: ago(0), message: { role: 'user', content: '추가' } }) + '\n');
  writeTranscript(repo, 'llllllll-1111');
  const r = await main(['sync', '--no-summary'], repo);
  fs.chmodSync(target, 0o600);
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

test('[실사용] 저장 경로가 바뀐 세션은 동기화 때 새 경로로 옮김(예전 위치에 쓸 수 없으면 다시 만듦)', async () => {
  writeTranscript(repo, 'mmmmmmmm-1111');
  writeTranscript(repo, 'nnnnnnnn-1111');
  await main(['sync', '--no-summary'], repo);
  const { saveState } = await import('../scripts/lib/state.mjs');
  // m: 예전 경로가 남아 있고 접근 가능 → 폴더째 이동
  const oldDir = tmpDir('old-store-');
  const m = loadState('mmmmmmmm-1111');
  fs.cpSync(path.join(m.projectDir, m.folder), path.join(oldDir, m.folder), { recursive: true });
  fs.rmSync(path.join(m.projectDir, m.folder), { recursive: true });
  fs.appendFileSync(path.join(oldDir, m.folder, `summary_${m.sessionId.slice(0, 8)}.md`), '\n- 직접 남긴 메모 (source: manual)\n');
  saveState({ ...m, projectDir: oldDir });
  // n: 예전 경로가 없음(권한·삭제) → 원본으로 다시 만듦
  const n = loadState('nnnnnnnn-1111');
  fs.rmSync(path.join(n.projectDir, n.folder), { recursive: true });
  saveState({ ...n, projectDir: path.join(tmpDir(), 'gone-store') });

  const r = await main(['sync', '--no-summary'], repo);
  assert.equal(r.code, 0, r.out);
  for (const id of ['mmmmmmmm-1111', 'nnnnnnnn-1111']) {
    const s = loadState(id);
    assert.ok(s.projectDir.startsWith(storage), id);
    assert.ok(fs.readFileSync(transcriptFilePath(s), 'utf8').includes('빠진 세션 질문'), id);
  }
  assert.ok(fs.readFileSync(summaryPath(loadState('mmmmmmmm-1111')), 'utf8').includes('직접 남긴 메모'), '옮긴 폴더의 내용 유지');
  assert.equal(fs.existsSync(path.join(oldDir, m.folder)), false, '예전 폴더는 옮겨짐');
});

test('[Inbox] 동기화는 분류할 수 없는 세션을 Inbox로 가져오고, 예전 폴더 이름 프로젝트에 있던 세션도 Inbox로 옮김', async () => {
  const loose = tmpDir('loose-');
  writeTranscript(loose, 'oooooooo-1111');
  writeTranscript(repo, 'pppppppp-1111');
  const r = await main(['sync', '--all', '--no-summary'], repo);
  assert.equal(r.code, 0, r.out);
  const s = loadState('oooooooo-1111');
  assert.ok(s.projectDir.endsWith(`${path.sep}Inbox`), s.projectDir);
  // v1 시절처럼 폴더 이름 프로젝트에 기록된 경우
  const { saveState } = await import('../scripts/lib/state.mjs');
  const old = path.join(path.dirname(s.projectDir), path.basename(loose));
  fs.mkdirSync(old, { recursive: true });
  fs.renameSync(path.join(s.projectDir, s.folder), path.join(old, path.basename(s.folder)));
  saveState({ ...s, projectDir: old, folder: path.basename(s.folder) });
  await main(['sync', '--all', '--no-summary'], repo);
  assert.ok(loadState('oooooooo-1111').projectDir.endsWith(`${path.sep}Inbox`));
});

test('[실사용] 사용자가 저장소를 직접 옮겨 둔 세션 폴더는 새로 만들지 않고 이어서 씀', async () => {
  writeTranscript(repo, 'qqqqqqqq-1111');
  await main(['sync', '--no-summary'], repo);
  const { saveState } = await import('../scripts/lib/state.mjs');
  const s = loadState('qqqqqqqq-1111');
  fs.appendFileSync(summaryPath(s), '\n- 옮겨 온 메모 (source: manual)\n');
  // 상태는 예전(접근 불가) 경로를 가리키지만, 폴더는 이미 새 저장소에 있음
  saveState({ ...s, projectDir: path.join(tmpDir(), 'old-unreachable') });
  await main(['sync', '--no-summary'], repo);
  const after = loadState('qqqqqqqq-1111');
  const all = fs.readdirSync(path.join(after.projectDir, 'in-progress')).filter(n => n.endsWith('_qqqqqqqq'));
  assert.equal(all.length, 1, all.join(','));
  assert.ok(fs.readFileSync(summaryPath(after), 'utf8').includes('옮겨 온 메모'));
  assert.equal((fs.readFileSync(transcriptFilePath(after), 'utf8').match(/빠진 세션 질문/g) || []).length, 1, '원문 중복 없음');
});

test('sync --session은 그 세션만 새 대화를 옮기고 밀린 부분만 요약', async () => {
  const a = writeTranscript(repo, 'eeeeeeee-1111');
  writeTranscript(repo, 'ffffffff-1111');
  const r = await main(['sync', '--session', 'eeeeeeee'], repo);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /eeeeeeee/);
  assert.match(r.out, /밀린 요약을 갱신했습니다/);
  assert.equal(loadState('eeeeeeee-1111').summary, 'done');
  assert.equal(loadState('ffffffff-1111'), null, '다른 세션은 건드리지 않음');

  // 대화가 더 생기면 그 부분만 이어서 옮기고 요약
  const before = loadState('eeeeeeee-1111').summarizedMdBytes;
  fs.appendFileSync(a, JSON.stringify({ type: 'user', cwd: repo, sessionId: 'eeeeeeee-1111', timestamp: new Date().toISOString(), message: { role: 'user', content: '추가 질문' } }) + '\n');
  const r2 = await main(['sync', '--session', 'eeeeeeee'], repo);
  assert.equal(r2.code, 0, r2.out);
  const s = loadState('eeeeeeee-1111');
  assert.ok(fs.readFileSync(transcriptFilePath(s), 'utf8').includes('추가 질문'));
  assert.ok(s.summarizedMdBytes > before);

  const r3 = await main(['sync', '--session', 'eeeeeeee'], repo);
  assert.match(r3.out, /밀린 요약이 없습니다/);
});

test('sync --session: 폴더 이름으로도 지정, 없는 세션은 code 1', async () => {
  writeTranscript(repo, 'abababab-1111');
  await main(['sync', '--session', 'abababab', '--no-summary'], repo);
  const folder = path.basename(loadState('abababab-1111').folder);
  const r = await main(['sync', '--session', folder, '--no-summary'], repo);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /요약은 건너뛰었습니다/);
  const miss = await main(['sync', '--session', 'zzzzzzzz'], repo);
  assert.equal(miss.code, 1);
  assert.match(miss.out, /찾지 못했습니다/);
});
