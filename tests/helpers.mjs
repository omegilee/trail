import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function tmpDir(prefix = 'trail-test-') {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

export function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

export function makeGitRepo(dir = tmpDir('trail-repo-')) {
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  writeFile(path.join(dir, 'README.md'), 'x\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  return dir;
}

/** 테스트마다 플러그인 데이터 폴더를 임시로 바꾼다. */
export function useDataDir() {
  const dir = tmpDir('trail-data-');
  process.env.CLAUDE_PLUGIN_DATA = dir;
  return dir;
}

/** 환경변수를 잠시 바꿔 fn을 실행하고 원래대로 돌린다. */
export function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) {
    saved[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// 테스트가 실제 ~/trail·~/.claude를 건드리지 않도록 프로세스 전체의 HOME을 임시 폴더로 바꾼다.
// (os.homedir()는 HOME을 따른다. 하위 프로세스도 이 HOME을 물려받는다.)
if (!process.env.TRAIL_TEST_HOME) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trail-test-home-')));
  process.env.TRAIL_TEST_HOME = home;
  process.env.HOME = home;
}
