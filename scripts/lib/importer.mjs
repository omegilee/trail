import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from './config.mjs';
import { findProjectRoot, claimProjectDir, projectOwner } from './project.mjs';
import { newState, loadState, withLock } from './state.mjs';
import { projectDirFor, persist } from './session.mjs';
import { captureTranscript } from './capture.mjs';
import { applyTimeRules } from './status.mjs';
import { nowLocal } from './paths.mjs';
import { isAgyStep, entryTime, userQuestionText, isAntigravityTranscript } from './transcript.mjs';

export { isAntigravityTranscript };

/** Claude Code가 대화 기록 폴더 이름을 만드는 규칙: 영숫자가 아닌 문자는 '-'. */
export const encodeProjectPath = p => p.replace(/[^A-Za-z0-9]/g, '-');

export function claudeProjectsDir() {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
}

/**
 * Claude Code가 남긴 대화 기록(.jsonl) 목록. projectRoot가 있으면 그 프로젝트(와 하위 폴더에서 연 세션)만.
 * @returns {string[]}
 */
export function listTranscripts({ projectRoot } = {}) {
  const base = claudeProjectsDir();
  let dirs = [];
  try {
    dirs = fs.readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  } catch {
    return [];
  }
  if (projectRoot) {
    const enc = encodeProjectPath(projectRoot);
    dirs = dirs.filter(d => d === enc || d.startsWith(`${enc}-`));
  }
  const files = [];
  for (const d of dirs) {
    try {
      for (const f of fs.readdirSync(path.join(base, d))) if (f.endsWith('.jsonl')) files.push(path.join(base, d, f));
    } catch { /* 읽을 수 없는 폴더 */ }
  }
  return files;
}

/**
 * 대화 기록 파일의 세션 ID. Claude Code는 `<ID>.jsonl`, Antigravity는 `brain/<ID>/.system_generated/logs/transcript.jsonl`.
 */
export function sessionIdFromTranscript(file) {
  const parts = path.resolve(file).split(path.sep);
  const i = parts.lastIndexOf('.system_generated');
  if (i > 0 && /^transcript(_full)?\.jsonl$/.test(path.basename(file))) return parts[i - 1];
  return path.basename(file, '.jsonl');
}


const isTurn = o => (isAgyStep(o) ? Boolean(userQuestionText(o)) || (o.type === 'PLANNER_RESPONSE' && o.source === 'MODEL') : o.type === 'user' || o.type === 'assistant');

/** 대화 기록에서 작업 폴더(cwd, Claude Code만 있음), 첫 시각, 마지막 대화 시각을 읽는다. */
function scan(file) {
  let cwd = null;
  let first = null;
  let last = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (!cwd && typeof o.cwd === 'string') cwd = o.cwd;
    const t = entryTime(o);
    if (!first && t) first = t;
    if (isTurn(o) && t && (!last || t > last)) last = t;
  }
  return { cwd, first, last };
}

/**
 * 저장 경로(storage·project 설정)가 바뀐 세션을 새 위치로 옮긴다.
 * 예전 폴더에 접근할 수 있으면 폴더째 옮기고, 없거나 접근할 수 없으면(권한·삭제) 대화 원본으로 다시 만들도록 초기화한다.
 */
/** 새 위치에 이 세션의 폴더(`<상태>/<일시>_<제목>_<ID 8자리>`, 예전 `<제목>_<ID 8자리>` 포함)가 이미 있으면 그 상대 경로. */
function findExistingFolder(dir, sessionId) {
  const suffix = `_${sessionId.slice(0, 8)}`;
  for (const status of ['in-progress', 'planned', 'dropped', 'done', 'closed']) {
    let names = [];
    try {
      names = fs.readdirSync(path.join(dir, status));
    } catch {
      continue;
    }
    const hit = names.find(n => n.endsWith(suffix));
    if (hit) return path.join(status, hit);
  }
  return null;
}

function relocate(s, wantDir) {
  if (s.projectDir === wantDir) return s;
  const out = { ...s, projectDir: wantDir };
  // 사용자가 저장소를 직접 옮겨 둔 경우: 그 폴더를 그대로 이어서 쓴다(반영 위치·요약 유지).
  const adopted = findExistingFolder(wantDir, s.sessionId);
  if (adopted) return { ...out, folder: adopted };
  const from = s.folder ? path.join(s.projectDir, s.folder) : null;
  const to = s.folder ? path.join(wantDir, s.folder) : null;
  try {
    if (!from || !fs.existsSync(from) || fs.existsSync(to)) throw new Error('not movable');
    claimProjectDir(wantDir, projectOwner(s.projectRoot));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    try {
      fs.renameSync(from, to);
    } catch {
      fs.cpSync(from, to, { recursive: true }); // 다른 볼륨이면 복사 후 정리
      fs.rmSync(from, { recursive: true, force: true });
    }
    return out;
  } catch {
    return { ...out, folder: null, transcriptOffset: 0, summarizedMdBytes: 0, summary: null, summaryAt: null };
  }
}

/**
 * 대화 기록 하나를 Trail 기록으로 가져오거나(없으면), 늘어난 대화를 이어서 옮긴다.
 * 대화가 없는 기록, 사라진 작업 폴더, Trail이 꺼진 프로젝트는 건너뛴다(null).
 * @returns {Promise<{id:string, projectDir:string, created:boolean}|null>}
 */
export async function importTranscript(file, { now = new Date(), rootCache = new Map() } = {}) {
  const id = sessionIdFromTranscript(file);
  let info;
  try {
    info = scan(file);
  } catch {
    return null;
  }
  let projectRoot;
  if (info.cwd && fs.existsSync(info.cwd)) {
    if (!rootCache.has(info.cwd)) rootCache.set(info.cwd, findProjectRoot(info.cwd));
    projectRoot = rootCache.get(info.cwd);
  } else {
    // Antigravity 기록에는 작업 폴더가 없다. 훅이 이미 만든 세션이면 그 프로젝트로 이어 옮긴다.
    projectRoot = loadState(id)?.projectRoot;
    if (!projectRoot) return null;
  }
  const config = loadConfig(projectRoot);
  if (!config.enabled) return null;

  return withLock(id, async () => {
    let s = loadState(id);
    const had = Boolean(s?.folder);
    if (!s) {
      s = newState({
        sessionId: id, projectRoot, projectDir: projectDirFor(projectRoot, config),
        startedAt: nowLocal(new Date(info.first || Date.now())), transcriptPath: file,
        agent: isAntigravityTranscript(file) ? 'antigravity' : 'claude',
      });
    }
    if (!s.transcriptPath) s.transcriptPath = file;
    s = relocate(s, projectDirFor(projectRoot, config));
    s = captureTranscript(s, config);
    if (!s.folder) return null; // 옮길 대화가 없음
    if (info.last) {
      const last = nowLocal(new Date(info.last));
      if (!s.lastActivity || last > s.lastActivity) s.lastActivity = last;
    }
    s = persist(applyTimeRules(s, now, config.timing), config);
    return { id, projectDir: s.projectDir, created: !had };
  });
}
