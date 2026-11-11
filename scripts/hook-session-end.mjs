import { runHook } from './lib/hookio.mjs';
import { openSession, persist, refreshIndex } from './lib/session.mjs';
import { withLock, loadState } from './lib/state.mjs';
import { captureTranscript } from './lib/capture.mjs';
import { ensureSessionFolder } from './lib/store.mjs';
import { hasPending } from './lib/summary.mjs';
import { cancelScheduled, runSummaryNow } from './lib/schedule.mjs';
import { nowLocal } from './lib/paths.mjs';

// 종료 신호(있을 때만): 원문을 마무리하고, 예약을 취소한 뒤 밀린 대화가 있으면 바로 요약한다.
// 요약은 분리된 프로세스라 SessionEnd 시간 제한과 무관하다.
runHook('session-end', async input => {
  const opened = openSession(input);
  if (!opened) return;
  let s;
  await withLock(input.session_id, async () => {
    s = loadState(input.session_id) || opened.state;
    if (input.transcript_path) s.transcriptPath = input.transcript_path;
    s = ensureSessionFolder(s, opened.config);
    s = captureTranscript(s);
    s.lastActivity = nowLocal();
    s = persist(s, opened.config);
  });
  await cancelScheduled(input.session_id);
  if (opened.config.summary.mode === 'auto' && hasPending(s)) runSummaryNow(input.session_id);
  refreshIndex(opened.state.projectDir);
});
