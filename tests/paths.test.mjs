import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../scripts/lib/paths.mjs';
import { tmpDir, withEnv } from './helpers.mjs';

test('dataDir: 환경변수가 없으면 설치된 Trail 데이터 폴더(trail·trail-*) 중 세션이 가장 많은 곳', () => {
  const config = tmpDir('claude-config-');
  const base = path.join(config, 'plugins', 'data');
  for (const [name, n] of [['trail', 1], ['trail-trail-local', 3], ['trail-inline', 2], ['other', 9]]) {
    fs.mkdirSync(path.join(base, name, 'sessions'), { recursive: true });
    for (let i = 0; i < n; i++) fs.writeFileSync(path.join(base, name, 'sessions', `${i}.json`), '{}');
  }
  withEnv({ CLAUDE_PLUGIN_DATA: undefined, TRAIL_DATA_DIR: undefined, CLAUDE_CONFIG_DIR: config }, () => {
    assert.equal(dataDir(), path.join(base, 'trail-trail-local'));
  });
});

test('dataDir: 설치 폴더가 없으면 plugins/data/trail, 환경변수가 있으면 그 값', () => {
  const config = tmpDir('claude-config-');
  withEnv({ CLAUDE_PLUGIN_DATA: undefined, TRAIL_DATA_DIR: undefined, CLAUDE_CONFIG_DIR: config }, () => {
    assert.equal(dataDir(), path.join(config, 'plugins', 'data', 'trail'));
  });
  withEnv({ CLAUDE_PLUGIN_DATA: undefined, TRAIL_DATA_DIR: '/x/y' }, () => assert.equal(dataDir(), '/x/y'));
});
