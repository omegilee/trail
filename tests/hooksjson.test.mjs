import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('[리뷰] node가 없어도 모든 훅 명령이 exit 0', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'hooks/hooks.json'), 'utf8'));
  const cmds = Object.values(cfg.hooks).flat().flatMap(g => g.hooks).map(h => h.command);
  assert.ok(cmds.length >= 5);
  for (const c of cmds) {
    const r = spawnSync('/bin/sh', ['-c', c], { env: { PATH: '/nonexistent', CLAUDE_PLUGIN_ROOT: root }, input: '{}' });
    assert.equal(r.status, 0, c);
  }
});
