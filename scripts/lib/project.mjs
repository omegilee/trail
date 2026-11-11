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

function claimable(dir) {
  try {
    return fs.readdirSync(dir).length === 0;
  } catch {
    return true; // 없음
  }
}

/** 경로 구분자·앞쪽 점을 없애 저장소 밖으로 나가지 못하게 한다. 빈 이름은 'root'. */
export function safeName(name) {
  const n = String(name || '').replace(/[/\\]/g, '-').replace(/\.\.+/g, '.').replace(/^\.+/, '').trim();
  return n || 'root';
}

/**
 * 저장소 안 프로젝트 폴더를 정한다. 이름이 다른 경로의 것이거나, Trail 것이 아닌 내용이 있는 폴더면
 * `<name>-<sha1(projectRoot) 앞 4자리>`(그것도 막히면 8자리)를 쓴다.
 */
export const INBOX = 'Inbox';

/** git 저장소이거나 .claude/trail.yaml이 있으면 독립 프로젝트. 아니면(홈·임시·다운로드 폴더 등) Inbox로 모은다. */
export function isClassified(projectRoot) {
  return fs.existsSync(path.join(projectRoot, '.git')) || fs.existsSync(path.join(projectRoot, '.claude', 'trail.yaml'));
}

/** 프로젝트 기록 폴더의 주인 표시(.trail-project 내용). Inbox는 여러 폴더가 함께 쓰므로 'inbox'. */
export function projectOwner(projectRoot) {
  return isClassified(projectRoot) ? projectRoot : 'inbox';
}

export function resolveProjectDir(storage, name, projectRoot, { claim = true } = {}) {
  const ownerValue = projectOwner(projectRoot);
  const base = safeName(isClassified(projectRoot) ? name : INBOX);
  const hash = crypto.createHash('sha1').update(projectRoot).digest('hex');
  const candidates = [base, `${base}-${hash.slice(0, 4)}`, `${base}-${hash.slice(0, 8)}`];
  for (const candidate of candidates) {
    const dir = path.join(storage, candidate);
    const current = owner(dir);
    if (current === ownerValue) return dir;
    if (current === null && claimable(dir)) {
      if (claim) claimProjectDir(dir, ownerValue);
      return dir;
    }
  }
  return path.join(storage, candidates[2]);
}

/** 프로젝트 기록 폴더를 만들고 주인(프로젝트 루트 또는 'inbox')을 적어 둔다. 이미 있으면 그대로. */
export function claimProjectDir(dir, ownerValue) {
  fs.mkdirSync(dir, { recursive: true });
  const marker = path.join(dir, '.trail-project');
  if (!fs.existsSync(marker)) fs.writeFileSync(marker, ownerValue + '\n');
}
