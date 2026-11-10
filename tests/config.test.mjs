import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../scripts/lib/config.mjs';
import { tmpDir, writeFile } from './helpers.mjs';

test('설정 파일이 없으면 기본값', () => {
  const c = loadConfig(tmpDir());
  assert.equal(c.enabled, true);
  assert.equal(c.storage, path.join(os.homedir(), 'trail'));
  assert.equal(c.project, null);
  assert.deepEqual(c.summary, { mode: 'auto', model: 'claude-haiku-5-5' });
  assert.deepEqual(Object.keys(c.types), ['rule-violation', 'improvement', 'decision', 'follow-up']);
  assert.equal(c.types['rule-violation'].label, '룰 위반');
  assert.deepEqual(c.rules, {});
});

test('프로젝트 설정이 기본 타입에 병합되고 ~가 확장됨', () => {
  const root = tmpDir();
  writeFile(path.join(root, '.claude/trail.yaml'),
    'storage: ~/x\nproject: app\ntypes:\n  perf: { label: 성능, fields: [target, metric] }\nsummary:\n  mode: manual\nrules:\n  id_pattern: "^S-"\n');
  const c = loadConfig(root);
  assert.equal(c.storage, path.join(os.homedir(), 'x'));
  assert.equal(c.project, 'app');
  assert.deepEqual(c.types.perf, { label: '성능', fields: ['target', 'metric'] });
  assert.equal(c.types.decision.label, '결정 사항');
  assert.deepEqual(c.summary, { mode: 'manual', model: 'claude-haiku-5-5' });
  assert.equal(c.rules.id_pattern, '^S-');
});

test('enabled: false를 읽음', () => {
  const root = tmpDir();
  writeFile(path.join(root, '.claude/trail.yaml'), 'enabled: false\n');
  assert.equal(loadConfig(root).enabled, false);
});

test('깨진 YAML이면 기본값', () => {
  const root = tmpDir();
  writeFile(path.join(root, '.claude/trail.yaml'), 'types: [unclosed\n  : :\n');
  const c = loadConfig(root);
  assert.equal(c.enabled, true);
  assert.equal(c.summary.mode, 'auto');
});

test('상대 storage 경로는 프로젝트 루트 기준', () => {
  const root = tmpDir();
  writeFile(path.join(root, '.claude/trail.yaml'), 'storage: rec\n');
  assert.equal(loadConfig(root).storage, path.join(root, 'rec'));
});
