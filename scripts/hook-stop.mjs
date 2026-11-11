import { runHook } from './lib/hookio.mjs';
import { openSession, persist, refreshIndex } from './lib/session.mjs';
import { withLock, loadState } from './lib/state.mjs';
import { captureTranscript } from './lib/capture.mjs';
import { applyTimeRules } from './lib/status.mjs';
import { hasPending } from './lib/summary.mjs';
import { ensureScheduled } from './lib/schedule.mjs';
import { nowLocal } from './lib/paths.mjs';

// 응답 완료: 원문을 덧붙이고 활동 시각을 갱신한 뒤, 요약 예약(최대 N분마다)을 건다.
runHook('stop', async input => {
  const opened = openSession(input);
  if (!opened) return;
  let s;
  let indexChanged = false;
  await withLock(input.session_id, async () => {
    s = loadState(input.session_id) || opened.state;
    const before = { folder: s.folder, status: s.status };
    if (input.transcript_path) s.transcriptPath = input.transcript_path;
    const now = new Date();
    s.lastActivity = nowLocal(now);
    s = applyTimeRules(s, now, opened.config.timing);
    s = captureTranscript(s, opened.config);
    s = persist(s, opened.config);
    // 처음 기록이 생겼거나 상태가 바뀌었으면(자동 중단·완료에서 복귀 등) INDEX도 맞춘다.
    indexChanged = Boolean(s.folder) && (!before.folder || before.status !== s.status);
  });
  if (indexChanged) refreshIndex(s.projectDir);
  if (hasPending(s)) await ensureScheduled(input.session_id);
});
