import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { findProjectRoot, resolveProjectDir } from '../scripts/lib/project.mjs';
import { tmpDir, makeGitRepo } from './helpers.mjs';

test('git 저장소가 아니면 cwd를 반환', () => {
  const d = tmpDir();
  assert.equal(findProjectRoot(d), d);
});

test('git 하위 폴더에서 루트를 찾음', () => {
  const repo = makeGitRepo();
  const sub = path.join(repo, 'a/b');
  fs.mkdirSync(sub, { recursive: true });
  assert.equal(findProjectRoot(sub), repo);
});

test('같은 이름 다른 경로면 해시 접미사, 같은 경로는 같은 폴더', () => {
  const store = tmpDir();
  const a = resolveProjectDir(store, 'app', '/p/one');
  const b = resolveProjectDir(store, 'app', '/p/two');
  assert.equal(path.basename(a), 'app');
  assert.match(path.basename(b), /^app-[0-9a-f]{4}$/);
  assert.equal(resolveProjectDir(store, 'app', '/p/one'), a);
  assert.equal(resolveProjectDir(store, 'app', '/p/two'), b);
  assert.equal(fs.readFileSync(path.join(a, '.trail-project'), 'utf8').trim(), '/p/one');
});
