import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../scripts/cli.mjs';
import { encodeProjectPath } from '../scripts/lib/importer.mjs';
import { parseDoc } from '../scripts/lib/frontmatter.mjs';
import { tmpDir, useDataDir, writeFile, makeGitRepo } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
process.env.PATH = `${path.join(here, 'fixtures/bin')}:${process.env.PATH}`;

const RETRO = { headline: '숫자를 파고 코드를 뜯었다', done: '로그인 흐름을 고쳤다. [[summary_aaaaaaaa]]', improve: '- 테스트를 먼저 쓴다. [[summary_aaaaaaaa]]' };

let repo, other, storage;
beforeEach(() => {
  useDataDir();
  process.env.CLAUDE_CONFIG_DIR = tmpDir('claude-config-');
  storage = tmpDir('store-');
  repo = makeGitRepo();
  other = makeGitRepo();
  for (const r of [repo, other]) writeFile(path.join(r, '.claude/trail.yaml'), `storage: ${storage}\n`);
  process.env.FAKE_CLAUDE_OUT = JSON.stringify(RETRO);
  delete process.env.FAKE_CLAUDE_LOG;
  delete process.env.FAKE_CLAUDE_STDIN;
  delete process.env.TRAIL_SESSION_ID;
});

/** 로컬 시각(`2026-11-10 08:30`)들에 질문이 있는 Claude Code 대화 기록. */
function transcript(cwd, id, localTimes) {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', encodeProjectPath(cwd));
  fs.mkdirSync(dir, { recursive: true });
  const lines = [];
  for (const t of localTimes) {
    const ts = new Date(t).toISOString();
    lines.push({ type: 'user', cwd, sessionId: id, timestamp: ts, message: { role: 'user', content: `${id} 질문` } });
    lines.push({ type: 'assistant', cwd, sessionId: id, timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: '답' }] } });
  }
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.map(o => JSON.stringify(o)).join('\n') + '\n');
}

async function seed() {
  transcript(repo, 'aaaaaaaa-1111', ['2026-11-10 08:30', '2026-11-11 09:00']);
  transcript(repo, 'bbbbbbbb-1111', ['2026-11-03 10:00']);
  transcript(other, 'cccccccc-1111', ['2026-11-12 14:00']);
  await main(['sync', '--all', '--no-summary'], repo);
}

const projectRetro = (month, name = 'INDEX') => path.join(storage, path.basename(repo), 'retro', month, `${name}.md`);

test('retro --week: 현재 프로젝트 월 파일에 주 섹션, LLM 결과와 수치', async () => {
  await seed();
  process.env.FAKE_CLAUDE_STDIN = path.join(storage, 'stdin.log');
  const r = await main(['retro', '--week', '2026-W46'], repo);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /회고를 만들었습니다: .* · 2주차 \(11-09 ~ 11-15\) · 세션 1개/);
  const { data, body } = parseDoc(fs.readFileSync(projectRetro('2026-11', '2026-11_2주차'), 'utf8'));
  assert.equal(data.범위, path.basename(repo));
  assert.equal(data.주차, '2026-W46');
  assert.ok(body.includes('**숫자를 파고 코드를 뜯었다**'));
  assert.ok(body.includes('| 질문 | 2 |'));
  const prompt = fs.readFileSync(process.env.FAKE_CLAUDE_STDIN, 'utf8');
  assert.ok(prompt.includes('[[summary_aaaaaaaa]]'));
  assert.ok(!prompt.includes('[[summary_bbbbbbbb]]')); // 다른 주
  assert.ok(!prompt.includes('[[summary_cccccccc]]')); // 다른 프로젝트
});

test('retro --all --week(값 없음 + 다음 플래그): 전체 회고, 프로젝트별 표', async () => {
  await seed();
  const r = await main(['retro', '--week', '--all'], repo);
  assert.equal(r.code, 0, r.out);
  // 오늘 기준 직전 주라 세션이 없을 수 있다: 기간을 지정해 다시 확인
  const r2 = await main(['retro', '--all', '--month', '2026-11'], repo);
  assert.equal(r2.code, 0, r2.out);
  const doc = fs.readFileSync(path.join(storage, 'retro', '2026-11', 'INDEX.md'), 'utf8');
  assert.equal(parseDoc(doc).data.범위, '전체');
  assert.ok(doc.includes('#### 프로젝트별'));
  assert.ok(doc.includes('| 세션 | 3 |'));
});

test('retro --no-llm: LLM을 부르지 않고 수치·모음만', async () => {
  await seed();
  process.env.FAKE_CLAUDE_LOG = path.join(storage, 'claude.log');
  const r = await main(['retro', '--month', '2026-11', '--no-llm'], repo);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /건너뛰었습니다/);
  assert.equal(fs.existsSync(process.env.FAKE_CLAUDE_LOG), false);
  assert.ok(fs.readFileSync(projectRetro('2026-11'), 'utf8').includes('--no-llm으로 건너뛰었습니다'));
});

test('LLM 실패: 수치만 쓰고 llm=failed, 종료 코드 1, 다시 실행하면 교체', async () => {
  await seed();
  process.env.FAKE_CLAUDE_OUT = 'not json';
  const r = await main(['retro', '--week', '2026-W46'], repo);
  assert.equal(r.code, 1);
  assert.ok(fs.readFileSync(projectRetro('2026-11', '2026-11_2주차'), 'utf8').includes('llm=failed'));
  process.env.FAKE_CLAUDE_OUT = JSON.stringify(RETRO);
  await main(['retro', '--week', '2026-W46'], repo);
  const doc = fs.readFileSync(projectRetro('2026-11', '2026-11_2주차'), 'utf8');
  assert.ok(!doc.includes('llm=failed'));
  assert.equal(doc.match(/<!-- trail:week 2026-W46/g).length, 1);
});

test('세션 없는 기간은 파일을 만들지 않음, 잘못된 기간은 오류', async () => {
  await seed();
  const r = await main(['retro', '--month', '2026-09'], repo);
  assert.equal(r.code, 0);
  assert.match(r.out, /기간 안 세션이 없습니다/);
  assert.equal(fs.existsSync(projectRetro('2026-09')), false);
  const bad = await main(['retro', '--week', '46'], repo);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /--week/);
});

test('retro --from/--to: 별도 파일', async () => {
  await seed();
  const r = await main(['retro', '--from', '2026-11-01', '--to', '2026-11-11'], repo);
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.existsSync(path.join(storage, path.basename(repo), 'retro', '기간_2026-11-01_2026-11-11.md')));
});
