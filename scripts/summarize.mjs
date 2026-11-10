// SessionEnd 또는 /trail:summarize가 띄우는 요약 프로세스. 항상 TRAIL_INTERNAL=1 환경에서 실행된다.
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './lib/paths.mjs';
import { logError } from './lib/hookio.mjs';

const sessionId = process.argv[2];
try {
  if (process.env.TRAIL_SUMMARIZE_DRY === '1') {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.appendFileSync(path.join(dataDir(), 'summarize-dry.log'), `${sessionId} TRAIL_INTERNAL=${process.env.TRAIL_INTERNAL}\n`);
  } else {
    const { summarizeSession } = await import('./lib/summary.mjs');
    await summarizeSession(sessionId);
  }
} catch (err) {
  logError('summarize', err);
}
