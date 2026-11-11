import { runHook } from './lib/hookio.mjs';
import { openSession, persist } from './lib/session.mjs';
import { withLock, loadState } from './lib/state.mjs';
import { applyTimeRules } from './lib/status.mjs';
import { hasPending } from './lib/summary.mjs';
import { ensureScheduled } from './lib/schedule.mjs';
import { nowLocal } from './lib/paths.mjs';

// 질문 제출: 활동 시각을 갱신하고(자동 중단·완료였다면 진행중으로), 사라진 요약 예약을 복구한다.
runHook('prompt', async input => {
  const opened = openSession(input);
  if (!opened) return;
  let s;
  await withLock(input.session_id, async () => {
    s = loadState(input.session_id) || opened.state;
    const now = new Date();
    s.lastActivity = nowLocal(now);
    s = persist(applyTimeRules(s, now, opened.config.timing), opened.config);
  });
  if (hasPending(s)) await ensureScheduled(input.session_id);
});
