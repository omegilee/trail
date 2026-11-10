import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runHook } from './lib/hookio.mjs';
import { openSession, persist, refreshIndex, uncommittedCount } from './lib/session.mjs';
import { withLock, loadState } from './lib/state.mjs';
import { captureTranscript } from './lib/capture.mjs';
import { ensureSessionFolder } from './lib/store.mjs';
import { nowLocal } from './lib/paths.mjs';

const summarizer = path.join(path.dirname(fileURLToPath(import.meta.url)), 'summarize.mjs');

/** 예산(1.5초) 안에 끝내야 하므로 요약은 분리된 프로세스로 띄우고 기다리지 않는다. */
function launchSummary(sessionId) {
  const child = spawn(process.execPath, [summarizer, sessionId], {
    detached: true, stdio: 'ignore', env: { ...process.env, TRAIL_INTERNAL: '1' },
  });
  child.unref();
}

runHook('session-end', async input => {
  const opened = openSession(input);
  if (!opened) return;
  let launch = false;
  await withLock(input.session_id, async () => {
    let s = loadState(input.session_id) || opened.state;
    if (input.transcript_path) s.transcriptPath = input.transcript_path;
    s = ensureSessionFolder(s, opened.config);
    s = captureTranscript(s);
    s.uncommitted = uncommittedCount(s.projectRoot);
    s.session = 'ended';
    s.endReason = typeof input.reason === 'string' ? input.reason : 'other';
    s.lastActivity = nowLocal();
    if (opened.config.summary.mode === 'auto' && s.summary !== 'done') {
      s.summary = 'pending';
      launch = true;
    }
    persist(s, opened.config);
  });
  refreshIndex(opened.state.projectDir);
  if (launch) launchSummary(input.session_id);
});
