import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.mjs';
import { loadState, saveState, withLock } from './state.mjs';
import { dataDir } from './paths.mjs';

const scriptsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STALE_SUMMARY_LOCK_MS = 10 * 60 * 1000;

export function isAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

const STALE_SCHEDULE_MS = 5 * 60 * 1000;

/**
 * 살아 있는 예약인가. 예약 시각이 5분 넘게 지났으면 pid가 살아 있어도
 * 재부팅·크래시 뒤 다른 프로세스가 재사용한 pid로 보고 무시한다.
 */
export function hasLiveSchedule(s, now = Date.now()) {
  if (!s?.scheduledAt || !s.schedulerPid) return false;
  const due = new Date(s.scheduledAt).getTime();
  if (!Number.isFinite(due) || now > due + STALE_SCHEDULE_MS) return false;
  return isAlive(s.schedulerPid);
}

/** 분리된 백그라운드 프로세스로 실행하고 기다리지 않는다. 앱이 꺼져도 계속 실행된다. */
function launch(script, args) {
  const child = spawn(process.execPath, [path.join(scriptsDir, script), ...args], {
    detached: true, stdio: 'ignore', env: { ...process.env, TRAIL_INTERNAL: '1' },
  });
  child.unref();
  return child.pid;
}

/**
 * 살아 있는 예약이 없으면 summary.interval_minutes 뒤에 요약하는 예약 프로세스를 하나 띄운다.
 * 세션당 하나만 유지한다(잠금 안에서 확인·기록). 새로 띄웠으면 true.
 */
export async function ensureScheduled(sessionId, now = new Date()) {
  return withLock(sessionId, async () => {
    const s = loadState(sessionId);
    if (!s) return false;
    const config = loadConfig(s.projectRoot);
    if (config.summary.mode === 'manual') return false;
    if (hasLiveSchedule(s, now.getTime())) return false;
    s.scheduledAt = new Date(now.getTime() + config.summary.intervalMinutes * 60_000).toISOString();
    s.schedulerPid = launch('scheduler.mjs', [sessionId]);
    saveState(s);
    return true;
  });
}

/** 걸려 있는 예약을 취소한다. */
export async function cancelScheduled(sessionId) {
  await withLock(sessionId, async () => {
    const s = loadState(sessionId);
    if (!s) return;
    if (hasLiveSchedule(s)) {
      try {
        process.kill(s.schedulerPid, 'SIGTERM');
      } catch { /* 이미 끝남 */ }
    }
    s.schedulerPid = null;
    s.scheduledAt = null;
    saveState(s);
  });
}

/** 지금 바로 요약을 백그라운드로 실행한다(기다리지 않음). */
export function runSummaryNow(sessionId, { full = false } = {}) {
  return launch('summarize.mjs', full ? [sessionId, '--full'] : [sessionId]);
}

/**
 * 세션별 요약을 한 번에 하나만 실행한다. 이미 실행 중이면 fn을 부르지 않고 false.
 * 10분 넘은 잠금은 죽은 프로세스가 남긴 것으로 보고 치운다.
 */
export async function runExclusive(sessionId, fn) {
  const dir = path.join(dataDir(), 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, `${sessionId}.summary.lock`);
  try {
    if (Date.now() - fs.statSync(lock).mtimeMs > STALE_SUMMARY_LOCK_MS) fs.rmSync(lock, { force: true });
  } catch { /* 잠금 없음 */ }
  let fd;
  try {
    fd = fs.openSync(lock, 'wx');
  } catch {
    return false;
  }
  try {
    await fn();
    return true;
  } finally {
    fs.closeSync(fd);
    fs.rmSync(lock, { force: true });
  }
}
