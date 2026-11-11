import { runHook } from './lib/hookio.mjs';
import { openSession, persist } from './lib/session.mjs';
import { withLock, loadState } from './lib/state.mjs';
import { captureTranscript } from './lib/capture.mjs';
import { ensureSessionFolder } from './lib/store.mjs';
import { applyTimeRules } from './lib/status.mjs';
import { hasPending } from './lib/summary.mjs';
import { ensureScheduled } from './lib/schedule.mjs';
import { nowLocal } from './lib/paths.mjs';

// 응답 완료: 원문을 덧붙이고 활동 시각을 갱신한 뒤, 요약 예약(최대 N분마다)을 건다.
runHook('stop', async input => {
  const opened = openSession(input);
  if (!opened) return;
  let s;
  await withLock(input.session_id, async () => {
    s = loadState(input.session_id) || opened.state;
    if (input.transcript_path) s.transcriptPath = input.transcript_path;
    const now = new Date();
    s.lastActivity = nowLocal(now);
    s = applyTimeRules(s, now, opened.config.timing);
    s = ensureSessionFolder(s, opened.config);
    s = captureTranscript(s);
    s = persist(s, opened.config);
  });
  if (hasPending(s)) await ensureScheduled(input.session_id);
});
