import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

/** git 루트를 찾는다. git 저장소가 아니면 cwd를 그대로 쓴다. */
export function findProjectRoot(cwd) {
  try {
    const out = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    }).toString().trim();
    return out ? fs.realpathSync(out) : cwd;
  } catch {
    return cwd;
  }
}

function owner(dir) {
  try {
    return fs.readFileSync(path.join(dir, '.trail-project'), 'utf8').trim();
  } catch {
    return null;
  }
}

/**
 * 저장소 안 프로젝트 폴더를 정한다. 같은 이름을 다른 경로가 쓰고 있으면
 * `<name>-<sha1(projectRoot) 앞 4자리>`를 쓴다.
 */
export function resolveProjectDir(storage, name, projectRoot) {
  const candidates = [name, `${name}-${crypto.createHash('sha1').update(projectRoot).digest('hex').slice(0, 4)}`];
  for (const candidate of candidates) {
    const dir = path.join(storage, candidate);
    const current = owner(dir);
    if (current === projectRoot) return dir;
    if (current === null) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, '.trail-project'), projectRoot + '\n');
      return dir;
    }
  }
  return path.join(storage, candidates[1]);
}
