import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatEntry, validateRuleId, appendEntry } from '../scripts/lib/entries.mjs';
import { tmpDir, writeFile } from './helpers.mjs';

test('룰 위반 한 줄 형식', () => {
  assert.equal(
    formatEntry('rule-violation', {}, { severity: 'high', ruleId: 'S-temporal', file: 'a.ts', content: '트레이스 누락', action: '수정' }, 'llm'),
    '- [high] S-temporal · a.ts — 트레이스 누락 → 수정 (source: llm)');
});

test('빈 필드는 생략', () => {
  assert.equal(formatEntry('rule-violation', {}, { content: '설명만' }, 'manual'), '- 설명만 (source: manual)');
});

test('기본 타입 필드 순서', () => {
  assert.equal(formatEntry('improvement', {}, { target: '인증', change: '3곳→1곳', reason: '중복' }, 'manual'), '- 인증 · 3곳→1곳 · 중복 (source: manual)');
  assert.equal(formatEntry('decision', {}, { decision: 'A안', alternatives: 'B안', reason: '단순' }, 'llm'), '- A안 · B안 · 단순 (source: llm)');
  assert.equal(formatEntry('follow-up', {}, { task: '문서화', priority: 'low', issue: '#3' }, 'llm'), '- 문서화 · low · #3 (source: llm)');
});

test('사용자 정의 타입 fields 순서, 없으면 content', () => {
  assert.equal(formatEntry('perf', { fields: ['target', 'metric'] }, { metric: 'p95', target: 'api' }, 'manual'), '- api · p95 (source: manual)');
  assert.equal(formatEntry('misc', {}, { content: '메모' }, 'manual'), '- 메모 (source: manual)');
});

test('줄바꿈은 한 줄로', () => {
  assert.equal(formatEntry('misc', {}, { content: 'a\nb' }, 'manual'), '- a b (source: manual)');
});

test('룰 ID 검증: 설정 없음 → null', () => {
  assert.equal(validateRuleId('anything', {}, tmpDir()), null);
  assert.equal(validateRuleId(undefined, { id_pattern: '^S-' }, tmpDir()), null);
});

test('id_pattern 불일치 → invalid', () => {
  assert.equal(validateRuleId('X-1', { id_pattern: '^[PCS]-[a-z0-9-]+$' }, tmpDir()), 'invalid');
  assert.equal(validateRuleId('S-temporal', { id_pattern: '^[PCS]-[a-z0-9-]+$' }, tmpDir()), null);
});

test('index에 없음 → unregistered (키·id 필드 모두 수집)', () => {
  const root = tmpDir();
  writeFile(path.join(root, 'rules/INDEX.yaml'), 'S-temporal:\n  file: a.md\nrules:\n  - id: C-auth\n');
  const rules = { index: 'rules/INDEX.yaml' };
  assert.equal(validateRuleId('S-temporal', rules, root), null);
  assert.equal(validateRuleId('C-auth', rules, root), null);
  assert.equal(validateRuleId('S-new', rules, root), 'unregistered');
});

test('index 파일이 없으면 검증하지 않음', () => {
  assert.equal(validateRuleId('S-x', { index: 'nope.yaml' }, tmpDir()), null);
});

test('섹션 끝에 추가, 다른 섹션 보존, 없으면 생성', () => {
  const f = path.join(tmpDir(), 'summary.md');
  fs.writeFileSync(f, '---\na: 1\n---\n# t\n\n## 룰 위반\n\n- 기존\n\n## 결정 사항\n\n');
  appendEntry(f, '룰 위반', '- 새 항목');
  appendEntry(f, '결정 사항', '- 결정');
  appendEntry(f, '성능', '- p95');
  assert.equal(fs.readFileSync(f, 'utf8'),
    '---\na: 1\n---\n# t\n\n## 룰 위반\n\n- 기존\n- 새 항목\n\n## 결정 사항\n\n- 결정\n\n## 성능\n\n- p95\n');
});
