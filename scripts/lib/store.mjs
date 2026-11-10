import fs from 'node:fs';
import path from 'node:path';
import { parseDoc, stringifyDoc } from './frontmatter.mjs';

/** `{YYYY-MM-DD}_{HHMM}_{session_id 앞 8자리}[_{slug}]` */
export function folderName(startedAt, sessionId, slug) {
  const date = startedAt.slice(0, 10);
  const hhmm = startedAt.slice(11, 13) + startedAt.slice(14, 16);
  return [date, hhmm, sessionId.slice(0, 8), slug].filter(Boolean).join('_');
}

/**
 * 요약 전 본문. 섹션은 항목이 생길 때만 만든다(/trail:note나 요약 단계에서 appendEntry가 생성).
 * @param {Record<string,{label:string}>} [_types] 호환을 위해 받지만 쓰지 않음
 */
export function summarySkeleton(_types) {
  return '\n# (요약 전)\n';
}

export function stateToFrontmatter(s) {
  return {
    session_id: s.sessionId,
    project: path.basename(s.projectDir),
    started: s.startedAt,
    ended: s.session === 'active' ? null : s.lastActivity,
    session: s.session,
    end_reason: s.endReason,
    status: s.status,
    stage: s.stage,
    status_source: s.statusSource,
    status_reason: s.statusReason,
    status_set_at: s.statusSetAt,
    uncommitted: s.uncommitted,
    summary: s.summary,
    work: s.work.map(({ lookup, ...w }) => w),
    evidence: s.evidence,
  };
}

export function sessionPath(state, file) {
  return path.join(state.projectDir, state.folder, file);
}

/** 세션 폴더가 없으면 `<status>/<folderName>/`에 summary.md·transcript.md를 만든다. */
export function ensureSessionFolder(state, config) {
  const s = { ...state };
  if (s.folder && fs.existsSync(path.join(s.projectDir, s.folder))) return s;
  s.folder = path.join(s.status, folderName(s.startedAt, s.sessionId, s.slug));
  const dir = path.join(s.projectDir, s.folder);
  fs.mkdirSync(dir, { recursive: true });
  const summary = path.join(dir, 'summary.md');
  if (!fs.existsSync(summary)) fs.writeFileSync(summary, stringifyDoc(stateToFrontmatter(s), summarySkeleton(config.types)));
  const transcript = path.join(dir, 'transcript.md');
  if (!fs.existsSync(transcript)) fs.writeFileSync(transcript, '# 대화 원문\n\n');
  return s;
}

/** status나 slug가 바뀌어 폴더 위치가 달라졌으면 rename 한 번으로 옮긴다. */
export function syncFolder(state) {
  const s = { ...state };
  const want = path.join(s.status, folderName(s.startedAt, s.sessionId, s.slug));
  if (s.folder === want) return s;
  const from = s.folder ? path.join(s.projectDir, s.folder) : null;
  const to = path.join(s.projectDir, want);
  if (from && fs.existsSync(from) && !fs.existsSync(to)) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    s.folder = want;
  } else if (!from || !fs.existsSync(from)) {
    s.folder = want;
  }
  return s;
}

/** summary.md의 frontmatter만 바꾼다. 폴더가 없으면(옮겨졌거나 지워짐) 아무것도 만들지 않는다. */
export function writeFrontmatter(state) {
  if (!state.folder) return;
  const file = sessionPath(state, 'summary.md');
  if (!fs.existsSync(path.dirname(file))) return;
  let body = '';
  try {
    body = parseDoc(fs.readFileSync(file, 'utf8')).body;
  } catch { /* 새로 씀 */ }
  fs.writeFileSync(file, stringifyDoc(stateToFrontmatter(state), body));
}
