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

// Antigravity: 플러그인 루트 hooks.json(이름 붙은 그룹 → 이벤트 → 처리기 배열). 명령은 플러그인 루트에서 실행된다.
const agy = JSON.parse(fs.readFileSync(path.join(root, 'hooks.json'), 'utf8'));
const agyHandlers = () => Object.values(agy).flatMap(g => Object.entries(g).filter(([k]) => k !== 'enabled').flatMap(([event, hs]) => hs.map(h => ({ event, ...h }))));

test('Antigravity hooks.json은 SessionStart·PreInvocation·Stop, 스크립트가 있고 이벤트 플래그를 넘김', () => {
  assert.deepEqual(Object.keys(agy.trail).sort(), ['PreInvocation', 'SessionStart', 'Stop']);
  for (const h of agyHandlers()) {
    const m = /^\/bin\/sh \.\/scripts\/agy-hook\.sh ([a-z-]+\.mjs) (\w+)$/.exec(h.command);
    assert.ok(m && fs.existsSync(path.join(root, 'scripts', m[1])), h.command);
    assert.equal(m[2], h.event);
  }
});

test('node가 없어도 Antigravity 훅 명령은 exit 0과 응답 JSON(Stop은 decision)', () => {
  for (const h of agyHandlers()) {
    const r = spawnSync('/bin/sh', ['-c', h.command], { cwd: root, env: { PATH: '/nonexistent', HOME: '/nonexistent' }, input: '{}', encoding: 'utf8' });
    assert.equal(r.status, 0, h.command);
    const out = JSON.parse(r.stdout);
    if (h.event === 'Stop') assert.equal(out.decision, 'stop');
  }
});

test('Antigravity 매니페스트·스킬: 버전 일치, 스킬 이름 = 폴더 이름', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, '.antigravity-plugin/plugin.json'), 'utf8'));
  const c = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(m.name, 'trail');
  assert.equal(m.version, c.version);
  const dir = path.join(root, m.skills);
  const names = fs.readdirSync(dir);
  assert.ok(names.length >= 6);
  for (const n of names) {
    const md = fs.readFileSync(path.join(dir, n, 'SKILL.md'), 'utf8');
    assert.match(md, new RegExp(`^---\\nname: ${n}\\ndescription: .+`));
  }
});

test('Antigravity 훅: PATH가 짧아도(앱이 띄운 경우) 흔한 위치의 node를 찾아 실행', () => {
  const node = process.execPath;
  const home = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'agy-home-'));
  fs.mkdirSync(path.join(home, '.local/bin'), { recursive: true });
  fs.symlinkSync(node, path.join(home, '.local/bin/node'));
  const r = spawnSync('/bin/sh', ['-c', '/bin/sh ./scripts/agy-hook.sh hook-stop.mjs Stop'], {
    cwd: root, env: { PATH: '/usr/bin:/bin', HOME: home, CLAUDE_PLUGIN_DATA: path.join(home, 'data') }, input: 'not json', encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { decision: 'stop' });
  assert.ok(fs.existsSync(path.join(home, 'data/trail.log')), 'node로 실제 실행됨(입력 오류 기록)');
});
