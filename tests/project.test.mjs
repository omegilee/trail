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

test('[리뷰] 프로젝트 이름의 경로 구분자·..·빈 이름은 안전한 이름으로', () => {
  const store = tmpDir();
  for (const bad of ['../evil', 'a/b', '..', '']) {
    const dir = resolveProjectDir(store, bad, `/p/${bad}x`);
    assert.equal(path.dirname(dir), store, bad);
    assert.ok(!path.basename(dir).includes('..'), bad);
  }
});

test('[리뷰] .trail-project 없는 비어있지 않은 기존 폴더는 차지하지 않음', () => {
  const store = tmpDir();
  fs.mkdirSync(path.join(store, 'app'));
  fs.writeFileSync(path.join(store, 'app/INDEX.md'), '내 노트');
  const dir = resolveProjectDir(store, 'app', '/p/app');
  assert.notEqual(dir, path.join(store, 'app'));
  assert.equal(fs.readFileSync(path.join(store, 'app/INDEX.md'), 'utf8'), '내 노트');
});
