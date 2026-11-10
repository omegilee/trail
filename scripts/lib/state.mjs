import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './paths.mjs';

/**
 * @typedef {{
 *   sessionId:string, projectRoot:string, projectDir:string, folder:string|null,
 *   startedAt:string, lastActivity:string,
 *   session:'active'|'ended'|'interrupted',
 *   status:'planned'|'in-progress'|'done'|'closed', stage:string,
 *   statusSource:'auto'|'manual', statusReason:string|null, statusSetAt:string,
 *   work:{branch?:string, issue?:number, pr?:number, prUrl?:string, prState?:string}[],
 *   evidence:{id:string, at:string, value:string}[],
 *   newEvidenceAfterManual:boolean, transcriptPath:string, transcriptOffset:number,
 *   endReason:string|null, uncommitted:number, summary:'pending'|'done'|'failed'|null,
 *   title:string|null, customTitle:string|null, aiTitle:string|null
 * }} State
 */

function sessionsDir() {
  return path.join(dataDir(), 'sessions');
}

function stateFile(sessionId) {
  return path.join(sessionsDir(), `${sessionId}.json`);
}

/** @returns {State} */
export function newState({ sessionId, projectRoot, projectDir, startedAt, transcriptPath }) {
  return {
    sessionId, projectRoot, projectDir, folder: null,
    startedAt, lastActivity: startedAt,
    session: 'active', status: 'closed', stage: 'none',
    statusSource: 'auto', statusReason: null, statusSetAt: startedAt,
    work: [], evidence: [], newEvidenceAfterManual: false,
    transcriptPath: transcriptPath || '', transcriptOffset: 0,
    endReason: null, uncommitted: 0, summary: null, title: null, customTitle: null, aiTitle: null,
  };
}

/** @returns {State|null} */
export function loadState(sessionId) {
  try {
    return JSON.parse(fs.readFileSync(stateFile(sessionId), 'utf8'));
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
 * 50ms 간격 최대 40회 재시도, 10초 넘은 잠금은 버려진 것으로 보고 제거한다.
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
        if (Date.now() - fs.statSync(lock).mtimeMs > 10_000) fs.rmSync(lock, { force: true });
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
