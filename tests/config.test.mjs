import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, globalOptionEnv } from '../scripts/lib/config.mjs';
import { tmpDir, writeFile, withEnv } from './helpers.mjs';

test('설정 파일이 없으면 기본값', () => {
  const c = loadConfig(tmpDir());
  assert.equal(c.enabled, true);
  assert.equal(c.storage, path.join(os.homedir(), 'trail'));
  assert.equal(c.project, null);
  assert.deepEqual(c.summary, { mode: 'auto', model: 'claude-haiku-5-5', intervalMinutes: 10, engine: 'auto', antigravityModel: 'gemini-4-neon-low' });
  assert.deepEqual(c.timing, { idleDropDays: 3, idleDoneDays: 7 });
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
  assert.deepEqual(c.summary, { mode: 'manual', model: 'claude-haiku-5-5', intervalMinutes: 10, engine: 'auto', antigravityModel: 'gemini-4-neon-low' });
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

const NO_GLOBAL = {
  CLAUDE_PLUGIN_OPTION_SUMMARY_MODEL: undefined, CLAUDE_PLUGIN_OPTION_SUMMARY_INTERVAL_MINUTES: undefined,
  CLAUDE_PLUGIN_OPTION_SUMMARY_MODE: undefined, CLAUDE_PLUGIN_OPTION_IDLE_DROP_DAYS: undefined, CLAUDE_PLUGIN_OPTION_IDLE_DONE_DAYS: undefined,
  TRAIL_OPT_SUMMARY_MODEL: undefined, TRAIL_OPT_SUMMARY_INTERVAL_MINUTES: undefined, TRAIL_OPT_SUMMARY_MODE: undefined,
  TRAIL_OPT_IDLE_DROP_DAYS: undefined, TRAIL_OPT_IDLE_DONE_DAYS: undefined,
};

test('전역 설정(CLAUDE_PLUGIN_OPTION_*)이 기본값을 덮고 프로젝트 설정이 전역을 덮음', () => {
  withEnv({ ...NO_GLOBAL, CLAUDE_PLUGIN_OPTION_SUMMARY_MODEL: 'claude-sonnet-5-5', CLAUDE_PLUGIN_OPTION_SUMMARY_INTERVAL_MINUTES: '30', CLAUDE_PLUGIN_OPTION_IDLE_DROP_DAYS: '5' }, () => {
    const root = tmpDir();
    writeFile(path.join(root, '.claude/trail.yaml'), 'summary:\n  interval_minutes: 15\n');
    const c = loadConfig(root);
    assert.equal(c.summary.model, 'claude-sonnet-5-5');
    assert.equal(c.summary.intervalMinutes, 15);
    assert.equal(c.timing.idleDropDays, 5);
    assert.equal(c.timing.idleDoneDays, 7);
  });
});

test('CLI용 TRAIL_OPT_*도 전역 설정으로 읽음', () => {
  withEnv({ ...NO_GLOBAL, TRAIL_OPT_SUMMARY_MODE: 'manual', TRAIL_OPT_IDLE_DONE_DAYS: '14' }, () => {
    const c = loadConfig(tmpDir());
    assert.equal(c.summary.mode, 'manual');
    assert.equal(c.timing.idleDoneDays, 14);
  });
});

test('잘못된 값은 무시하고 다음 순위', () => {
  withEnv({ ...NO_GLOBAL, CLAUDE_PLUGIN_OPTION_IDLE_DONE_DAYS: '9', CLAUDE_PLUGIN_OPTION_SUMMARY_MODE: 'weird' }, () => {
    const root = tmpDir();
    writeFile(path.join(root, '.claude/trail.yaml'), 'summary:\n  interval_minutes: -1\n  model: ""\ntiming:\n  idle_done_days: abc\n  idle_drop_days: 0\n');
    const c = loadConfig(root);
    assert.equal(c.summary.intervalMinutes, 10);
    assert.equal(c.summary.model, 'claude-haiku-5-5');
    assert.equal(c.summary.mode, 'auto');
    assert.equal(c.timing.idleDoneDays, 9);
    assert.equal(c.timing.idleDropDays, 3);
  });
});

test('소수 주기 허용(짧은 테스트 주기)', () => {
  withEnv(NO_GLOBAL, () => {
    const root = tmpDir();
    writeFile(path.join(root, '.claude/trail.yaml'), 'summary:\n  interval_minutes: 0.005\n');
    assert.equal(loadConfig(root).summary.intervalMinutes, 0.005);
  });
});

test('globalOptionEnv는 CLAUDE_PLUGIN_OPTION_X를 TRAIL_OPT_X로', () => {
  withEnv({ ...NO_GLOBAL, CLAUDE_PLUGIN_OPTION_SUMMARY_MODEL: 'm', CLAUDE_PLUGIN_OPTION_IDLE_DROP_DAYS: '4' }, () => {
    assert.deepEqual(globalOptionEnv(), { TRAIL_OPT_SUMMARY_MODEL: 'm', TRAIL_OPT_IDLE_DROP_DAYS: '4' });
  });
});
