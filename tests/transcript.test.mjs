import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertTranscript } from '../scripts/lib/transcript.mjs';
import { tmpDir } from './helpers.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/transcript.jsonl');
const hhmm = iso => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

test('사용자·Claude·도구 줄 변환, 결과 본문·thinking 제외', () => {
  const { markdown } = convertTranscript(fixture, 0);
  assert.ok(markdown.includes(`### 사용자 · ${hhmm('2026-11-10T05:30:00Z')}\n\n로그인 버그 고쳐줘\n`));
  assert.ok(markdown.includes('### Claude · ' + hhmm('2026-11-10T05:30:05Z') + '\n\n테스트부터 실행하겠습니다.\n'));
  assert.ok(markdown.includes('- 🔧 Bash: npm test\n'));
  assert.ok(markdown.includes('- 🔧 Edit: /p/src/a.ts\n'));
  assert.ok(markdown.includes('- 🔧 Grep\n'));
  for (const hidden of ['RESULT-BODY', '숨김', 'SIDECHAIN', 'META', 'REMINDER', 'echo done']) assert.ok(!markdown.includes(hidden), hidden);
  assert.ok(markdown.includes('좋아'));
});

test('모르는 type과 깨진 줄은 건너뛰고 미완성 마지막 줄은 남김', () => {
  const { markdown, offset } = convertTranscript(fixture, 0);
  assert.ok(!markdown.includes('PARTIAL'));
  const size = fs.statSync(fixture).size;
  assert.ok(offset < size);
});

test('offset 이후만 변환', () => {
  const dir = tmpDir();
  const f = path.join(dir, 't.jsonl');
  fs.copyFileSync(fixture, f);
  const a = convertTranscript(f, 0);
  assert.equal(convertTranscript(f, a.offset).markdown, '');
  fs.appendFileSync(f, '\n{"type":"user","timestamp":"2026-11-10T05:32:00.000Z","message":{"role":"user","content":"다음"}}\n');
  const b = convertTranscript(f, a.offset);
  assert.ok(b.markdown.includes('PARTIAL'));
  assert.ok(b.markdown.includes('다음'));
  assert.ok(!b.markdown.includes('로그인 버그'));
});

test('없는 파일이면 빈 결과', () => {
  assert.deepEqual(convertTranscript('/nope/x.jsonl', 7), { markdown: '', offset: 7, customTitle: null, aiTitle: null });
});

test('긴 도구 요약은 120자로 자름', () => {
  const dir = tmpDir();
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, JSON.stringify({ type: 'assistant', timestamp: '2026-11-10T05:30:00Z', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'x'.repeat(300) } }] } }) + '\n');
  const line = convertTranscript(f, 0).markdown.trim();
  assert.equal(line, '- 🔧 Bash: ' + 'x'.repeat(119) + '…');
});

test('앱 제목(custom-title)과 자동 제목(ai-title)의 최신 값을 돌려줌', () => {
  const dir = tmpDir();
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, [
    { type: 'ai-title', aiTitle: '처음 제목' },
    { type: 'ai-title', aiTitle: '나중 제목' },
    { type: 'custom-title', customTitle: '내용 확인' },
  ].map(o => JSON.stringify(o)).join('\n') + '\n');
  const r = convertTranscript(f, 0);
  assert.equal(r.aiTitle, '나중 제목');
  assert.equal(r.customTitle, '내용 확인');
  assert.equal(r.markdown, '');
  assert.deepEqual([convertTranscript(f, r.offset).aiTitle, convertTranscript(f, r.offset).customTitle], [null, null]);
});
