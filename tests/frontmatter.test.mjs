import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDoc, stringifyDoc } from '../scripts/lib/frontmatter.mjs';

test('frontmatter 왕복', () => {
  const t = stringifyDoc({ status: 'done', work: [{ pr: 3 }] }, '# 제목\n');
  assert.ok(t.startsWith('---\n'));
  assert.deepEqual(parseDoc(t), { data: { status: 'done', work: [{ pr: 3 }] }, body: '# 제목\n' });
});

test('frontmatter 없는 문서', () => {
  assert.deepEqual(parseDoc('본문'), { data: {}, body: '본문' });
});

test('깨진 frontmatter는 빈 data와 원문 body', () => {
  const t = '---\n: [\n---\n본문';
  assert.deepEqual(parseDoc(t), { data: {}, body: t });
});
