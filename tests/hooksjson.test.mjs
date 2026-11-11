import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'hooks/hooks.json'), 'utf8'));

test('hooks.json은 4개 이벤트, 스크립트가 실제로 있음', () => {
  assert.deepEqual(Object.keys(cfg.hooks).sort(), ['SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit']);
  for (const h of Object.values(cfg.hooks).flat().flatMap(g => g.hooks)) {
    const m = /scripts\/([a-z-]+\.mjs)/.exec(h.command);
    assert.ok(m && fs.existsSync(path.join(root, 'scripts', m[1])), h.command);
  }
});

test('node가 없어도 모든 훅 명령이 exit 0', () => {
  const cmds = Object.values(cfg.hooks).flat().flatMap(g => g.hooks).map(h => h.command);
  for (const c of cmds) {
    const r = spawnSync('/bin/sh', ['-c', c], { env: { PATH: '/nonexistent', CLAUDE_PLUGIN_ROOT: root }, input: '{}' });
    assert.equal(r.status, 0, c);
  }
});
