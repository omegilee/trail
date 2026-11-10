import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './paths.mjs';

export function logError(where, err) {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.appendFileSync(path.join(dataDir(), 'trail.log'),
      JSON.stringify({ at: new Date().toISOString(), where, error: String(err?.stack || err) }) + '\n');
  } catch { /* 로그도 실패하면 조용히 넘어감 */ }
}

/**
 * 훅 진입점. TRAIL_INTERNAL=1이면 바로 끝내고, stdin JSON을 handler에 넘긴다.
 * 어떤 경우에도 exit 0으로 끝나 Claude Code 세션을 막지 않는다.
 */
export async function runHook(name, handler) {
  if (process.env.TRAIL_INTERNAL === '1') process.exit(0);
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (input && typeof input === 'object' && typeof input.session_id === 'string') await handler(input);
  } catch (err) {
    logError(name, err);
  }
  process.exit(0);
}
