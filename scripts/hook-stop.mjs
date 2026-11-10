import { runHook } from './lib/hookio.mjs';
import { openSession, persist, reactivate } from './lib/session.mjs';
import { withLock, loadState } from './lib/state.mjs';
import { captureTranscript } from './lib/capture.mjs';
import { ensureSessionFolder } from './lib/store.mjs';
import { nowLocal } from './lib/paths.mjs';

runHook('stop', async input => {
  const opened = openSession(input);
  if (!opened) return;
  await withLock(input.session_id, async () => {
    let s = loadState(input.session_id) || opened.state;
    if (input.transcript_path) s.transcriptPath = input.transcript_path;
    s.lastActivity = nowLocal();
    reactivate(s);
    s = ensureSessionFolder(s, opened.config);
    s = captureTranscript(s);
    persist(s, opened.config);
  });
});
