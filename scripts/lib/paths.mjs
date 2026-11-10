import os from 'node:os';
import path from 'node:path';

export function expandHome(p) {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

/** 플러그인 데이터 폴더. 업데이트 후에도 유지되는 ${CLAUDE_PLUGIN_DATA}를 쓴다. */
export function dataDir() {
  return process.env.CLAUDE_PLUGIN_DATA || path.join(os.homedir(), '.claude/plugins/data/trail');
}
