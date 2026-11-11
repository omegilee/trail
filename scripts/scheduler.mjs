// 요약 예약 프로세스: 정해진 시각까지 기다렸다가 밀린 대화가 있으면 증분 요약한다.
// Stop 훅이 세션당 하나만 띄운다. 항상 TRAIL_INTERNAL=1 환경에서 실행된다.
import { loadState, saveState, withLock } from './lib/state.mjs';
import { ensureScheduled, runExclusive } from './lib/schedule.mjs';
import { summarizeSession, hasPending } from './lib/summary.mjs';
import { logError } from './lib/hookio.mjs';

const sessionId = process.argv[2];
const sleep = ms => new Promise(r => setTimeout(r, ms));

try {
  const due = new Date(loadState(sessionId)?.scheduledAt || 0).getTime();
  await sleep(Math.max(0, due - Date.now()));

  // 잠금 안에서 다시 읽어, 자기가 아직 유효한 예약인지 확인(취소·교체됐으면 종료).
  const mine = await withLock(sessionId, async () => {
    const s = loadState(sessionId);
    if (!s || s.schedulerPid !== process.pid) return false;
    s.schedulerPid = null;
    s.scheduledAt = null;
    saveState(s);
    return true;
  });

  if (mine && hasPending(loadState(sessionId))) {
    let ok = false;
    await runExclusive(sessionId, async () => { ok = await summarizeSession(sessionId); });
    // 요약하는 동안 새 대화가 쌓였을 때만 다음 예약을 건다. 실패했으면 다음 Q&A(Stop·질문 제출)가 다시 예약한다.
    if (ok && hasPending(loadState(sessionId))) await ensureScheduled(sessionId);
  }
} catch (err) {
  logError('scheduler', err);
}
