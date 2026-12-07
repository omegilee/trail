import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './paths.mjs';

/**
 * @typedef {{
 *   sessionId:string, projectRoot:string, projectDir:string, folder:string|null,
 *   startedAt:string, lastActivity:string,
 *   status:'planned'|'in-progress'|'dropped'|'done',
 *   statusSource:'default'|'time'|'manual', statusBy:string|null, statusReason:string|null, statusSetAt:string,
 *   transcriptPath:string, transcriptOffset:number,
 *   summary:'pending'|'done'|'failed'|'stale'|null, summaryAt:string|null, summarizedMdBytes:number,
 *   schedulerPid:number|null, scheduledAt:string|null,
 *   title:string|null, customTitle:string|null, aiTitle:string|null,
 *   agent?:'claude'|'antigravity'
 * }} State
 */

function sessionsDir() {
  return path.join(dataDir(), 'sessions');
}

function stateFile(sessionId) {
  return path.join(sessionsDir(), `${sessionId}.json`);
}

/** @returns {State} */
export function newState({ sessionId, projectRoot, projectDir, startedAt, transcriptPath, agent = 'claude' }) {
  return {
    agent,
    sessionId, projectRoot, projectDir, folder: null,
    startedAt, lastActivity: startedAt,
    status: 'in-progress', statusSource: 'default', statusBy: null, statusReason: null, statusSetAt: startedAt,
    transcriptPath: transcriptPath || '', transcriptOffset: 0,
    summary: null, summaryAt: null, summarizedMdBytes: 0,
    schedulerPid: null, scheduledAt: null,
    title: null, customTitle: null, aiTitle: null,
  };
}

const V1_FIELDS = ['stage', 'work', 'evidence', 'session', 'endReason', 'uncommitted', 'newEvidenceAfterManual', 'currentBranch', 'slug'];

/** v1 상태(증거·단계·세션 상태)를 v2 형식으로 옮긴다. 이미 v2면 빠진 필드만 채운다. */
export function normalizeState(raw) {
  const s = { ...raw };
  const isV1 = V1_FIELDS.some(k => k in raw) || raw.status === 'closed';
  for (const k of V1_FIELDS) delete s[k];
  if (s.status === 'closed') s.status = 'dropped';
  if (s.statusSource === 'auto' || !s.statusSource) s.statusSource = 'default';
  if (isV1) {
    // v1에서 정해진 계획·중단·완료는 그대로 유지한다(시간 규칙이 진행중으로 되돌리지 않게 명시 지정으로 이전).
    if (s.status !== 'in-progress' && s.statusSource !== 'manual') {
      s.statusSource = 'manual';
      s.statusBy = 'v1';
    }
    s.migratedFromV1 = true;
    if (raw.summary === 'done') s.v1SummaryDone = true;
  }
  const defaults = { statusBy: null, statusReason: null, summary: null, summaryAt: null, summarizedMdBytes: 0,
    schedulerPid: null, scheduledAt: null, title: null, customTitle: null, aiTitle: null, transcriptOffset: 0, folder: null };
  for (const [k, v] of Object.entries(defaults)) if (s[k] === undefined) s[k] = v;
  return s;
}

/** @returns {State|null} */
export function loadState(sessionId) {
  try {
    return normalizeState(JSON.parse(fs.readFileSync(stateFile(sessionId), 'utf8')));
  } catch {
    return null;
  }
}

export function saveState(state) {
  fs.mkdirSync(sessionsDir(), { recursive: true });
  const file = stateFile(state.sessionId);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file);
}

/** @returns {State[]} */
export function listStates() {
  let names = [];
  try {
    names = fs.readdirSync(sessionsDir()).filter(n => n.endsWith('.json'));
  } catch {
    return [];
  }
  return names.map(n => loadState(n.slice(0, -5))).filter(Boolean);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * 같은 세션의 훅이 동시에 실행돼도 상태가 깨지지 않게 잠금 파일로 감싼다.
 * 50ms 간격 최대 40회 재시도, 1.5초 넘은 잠금은 버려진 것으로 보고 제거한다.
 */
export async function withLock(sessionId, fn) {
  fs.mkdirSync(sessionsDir(), { recursive: true });
  const lock = path.join(sessionsDir(), `${sessionId}.lock`);
  let fd = null;
  for (let i = 0; i < 40 && fd === null; i++) {
    try {
      fd = fs.openSync(lock, 'wx');
    } catch {
      try {
        // 잠금은 몇 ms~수백 ms만 잡는다. 1.5초 넘게 남아 있으면 강제 종료된 훅이 남긴 것으로 본다.
        if (Date.now() - fs.statSync(lock).mtimeMs > 1_500) fs.rmSync(lock, { force: true });
      } catch { /* 잠금이 방금 풀림 */ }
      await sleep(50);
    }
  }
  if (fd === null) throw new Error(`lock timeout: ${sessionId}`);
  try {
    return await fn();
  } finally {
    fs.closeSync(fd);
    fs.rmSync(lock, { force: true });
  }
}
