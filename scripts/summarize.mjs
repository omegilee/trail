// 바로 요약하는 프로세스(SessionStart의 밀린 갱신, SessionEnd, trail CLI가 띄움).
// 항상 TRAIL_INTERNAL=1 환경에서 실행된다. 같은 세션의 요약이 이미 실행 중이면 바로 끝낸다.
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './lib/paths.mjs';
import { logError } from './lib/hookio.mjs';

const sessionId = process.argv[2];
const full = process.argv.includes('--full');
try {
  if (process.env.TRAIL_SUMMARIZE_DRY === '1') {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.appendFileSync(path.join(dataDir(), 'summarize-dry.log'), `${sessionId} TRAIL_INTERNAL=${process.env.TRAIL_INTERNAL}\n`);
  } else {
    const { summarizeSession } = await import('./lib/summary.mjs');
    const { runExclusive } = await import('./lib/schedule.mjs');
    await runExclusive(sessionId, () => summarizeSession(sessionId, { full }));
  }
} catch (err) {
  logError('summarize', err);
}
