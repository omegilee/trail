import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function expandHome(p) {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

/** 로컬 시간 `YYYY-MM-DDTHH:MM:SS` (시간대 표기 없음). */
export function nowLocal(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * 플러그인 데이터 폴더. 훅에는 ${CLAUDE_PLUGIN_DATA}가 주어지고, Bash 명령(CLI)에는 없으므로
 * SessionStart가 CLAUDE_ENV_FILE로 내보낸 TRAIL_DATA_DIR을 쓴다.
 */
export function dataDir() {
  return process.env.CLAUDE_PLUGIN_DATA || process.env.TRAIL_DATA_DIR || installedDataDir();
}

const sessionCount = dir => {
  try {
    return fs.readdirSync(path.join(dir, 'sessions')).length;
  } catch {
    return -1;
  }
};

/**
 * 세션 밖 터미널에서 `trail`을 부를 때(환경변수 없음): 플러그인 데이터 폴더 이름은 설치 방식에 따라
 * `trail-<마켓플레이스>`가 되므로, `trail`·`trail-*` 중 세션 기록이 가장 많은 폴더를 쓴다.
 */
function installedDataDir() {
  const base = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'plugins', 'data');
  let names = [];
  try {
    names = fs.readdirSync(base).filter(n => n === 'trail' || n.startsWith('trail-'));
  } catch { /* 폴더 없음 */ }
  const best = names.map(n => [n, sessionCount(path.join(base, n))]).sort((a, b) => b[1] - a[1])[0];
  return path.join(base, best && best[1] >= 0 ? best[0] : 'trail');
}
