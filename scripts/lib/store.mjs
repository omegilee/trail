import fs from 'node:fs';
import path from 'node:path';
import { parseDoc, stringifyDoc } from './frontmatter.mjs';
import { claimProjectDir, projectOwner } from './project.mjs';

const MAX_TITLE = 60;

/** 파일 이름에 못 쓰는 문자·제어 문자·앞쪽 점을 없애고 60자로 자른다. */
function safeTitle(t) {
  const clean = String(t || '').replace(/[\/\\:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').trim();
  return [...clean].slice(0, MAX_TITLE).join('').trim();
}

/** 시작 일시(`YYYY-MM-DDTHH:mm…`)를 `YYYY-MM-DD_HHmm`으로. 형식이 다르면 빈 문자열. */
function datePrefix(startedAt) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(startedAt || ''));
  return m ? `${m[1]}_${m[2]}${m[3]}` : '';
}

/**
 * 세션 폴더 이름: `<시작 일시 YYYY-MM-DD_HHmm>_<세션 제목>_<세션ID 앞 8자리>`.
 * 시작 일시를 앞에 둬서 탐색기(Obsidian 등)의 이름순 정렬이 곧 날짜순이 된다.
 * 제목은 사이드바와 같은 앱 제목(custom-title) > 자동 제목(ai-title) > 요약 제목 > "제목 없음".
 */
export function displayName(state) {
  const title = safeTitle(state.customTitle) || safeTitle(state.aiTitle) || safeTitle(state.title) || '제목 없음';
  return [datePrefix(state.startedAt), title, state.sessionId.slice(0, 8)].filter(Boolean).join('_');
}

// 폴더 이름이 이미 `<일시>_<세션 제목>_<ID>`이므로 안의 문서는 짧은 고정 이름을 쓴다.
const TRANSCRIPT_HEADER = '# 대화\n\n';
const hash = sessionId => sessionId.slice(0, 8);
export const summaryFileName = sessionId => `summary_${hash(sessionId)}.md`;
export const transcriptFileName = sessionId => `conversation_${hash(sessionId)}.md`;
const legacySummaryNames = base => [`${base}.md`, 'summary.md', '요약.md'];
const legacyTranscriptNames = base => [`${base}_원문.md`, 'transcript.md', '대화내용.md', '대화.md'];

/** 예전 이름의 문서를 summary_<해시>.md·conversation_<해시>.md로 바꾼다(이미 새 이름이 있으면 그대로). */
function migrateDocNames(dir, base, sessionId) {
  renameIfPresent(dir, legacySummaryNames(base), summaryFileName(sessionId));
  renameIfPresent(dir, legacyTranscriptNames(base), transcriptFileName(sessionId));
}

/**
 * 요약 전 본문. 섹션은 항목이 생길 때만 만든다(/trail:note나 요약 단계에서 appendEntry가 생성).
 * @param {Record<string,{label:string}>} [_types] 호환을 위해 받지만 쓰지 않음
 */
export function summarySkeleton(_types) {
  return '\n# (요약 전)\n';
}

const LABELS = {
  status: { planned: '계획', 'in-progress': '진행중', dropped: '중단', done: '완료' },
  statusSource: { default: '기본', time: '자동(시간)', manual: '수동' },
  summary: { pending: '대기', done: '완료', failed: '실패', stale: '재작성 대기' },
};

const label = (kind, v) => (v == null ? null : LABELS[kind][v] ?? v);

/**
 * 내부 상태를 요약 문서 속성(frontmatter)으로 옮긴다.
 * Obsidian 속성 패널이 표시할 수 있게 이름·값은 한글, 값은 문자열·날짜만 쓴다.
 */
export function stateToFrontmatter(s) {
  return {
    세션ID: s.sessionId,
    프로젝트: path.basename(s.projectDir),
    시작: s.startedAt,
    마지막활동: s.lastActivity,
    상태: label('status', s.status),
    판정: s.statusBy || label('statusSource', s.statusSource),
    판정사유: s.statusReason ?? null,
    판정시각: s.statusSetAt ?? null,
    요약: label('summary', s.summary),
    요약시각: s.summaryAt ?? null,
  };
}

/** 요약 문서 경로: `<폴더>/summary_<해시>.md` (세션 제목은 폴더 이름에 있음) */
export function summaryPath(state) {
  return path.join(state.projectDir, state.folder, summaryFileName(state.sessionId));
}

/** 대화 원문 경로: `<폴더>/conversation_<해시>.md` */
export function transcriptFilePath(state) {
  return path.join(state.projectDir, state.folder, transcriptFileName(state.sessionId));
}

/** 세션 폴더가 없으면 `<상태>/<일시_제목_ID>/`에 요약·원문 문서를 만든다. */
export function ensureSessionFolder(state, config) {
  const s = { ...state };
  if (s.folder && fs.existsSync(path.join(s.projectDir, s.folder))) {
    // 예전 원문 이름이면 덧붙이기 전에 대화내용.md로 바꾼다(두 파일로 갈라지지 않게).
    migrateDocNames(path.join(s.projectDir, s.folder), path.basename(s.folder), s.sessionId);
    return s;
  }
  if (s.folder) s.folder = null; // 기록이 지워졌으면 현재 상태·제목으로 다시 만든다
  s.folder = path.join(s.status, displayName(s));
  claimProjectDir(s.projectDir, projectOwner(s.projectRoot));
  fs.mkdirSync(path.join(s.projectDir, s.folder), { recursive: true });
  if (!fs.existsSync(summaryPath(s))) fs.writeFileSync(summaryPath(s), stringifyDoc(stateToFrontmatter(s), summarySkeleton(config.types)));
  if (!fs.existsSync(transcriptFilePath(s))) {
    fs.writeFileSync(transcriptFilePath(s), TRANSCRIPT_HEADER);
    // 머리글은 요약할 대화가 아니므로 이미 반영된 것으로 본다.
    s.summarizedMdBytes = Buffer.byteLength(TRANSCRIPT_HEADER);
  }
  return s;
}

function renameIfPresent(dir, names, to) {
  for (const n of names) {
    const from = path.join(dir, n);
    if (n !== to && fs.existsSync(from) && !fs.existsSync(path.join(dir, to))) {
      fs.renameSync(from, path.join(dir, to));
      return;
    }
  }
}

/**
 * 상태나 제목이 바뀌어 위치·이름이 달라졌으면 폴더를 rename 하고 안의 문서 이름도 맞춘다.
 * 예전 이름(summary.md·transcript.md, 이전 제목)도 새 이름으로 옮긴다.
 */
export function syncFolder(state) {
  const s = { ...state };
  const want = path.join(s.status, displayName(s));
  if (s.folder === want) {
    // 폴더는 그대로여도 예전 원문 이름(<제목>_<ID>_원문.md)이면 대화내용.md로 바꾼다.
    const dir = path.join(s.projectDir, s.folder);
    if (fs.existsSync(dir)) migrateDocNames(dir, path.basename(s.folder), s.sessionId);
    return s;
  }
  const from = s.folder ? path.join(s.projectDir, s.folder) : null;
  const to = path.join(s.projectDir, want);
  if (from && fs.existsSync(from) && !fs.existsSync(to)) {
    const oldBase = path.basename(s.folder);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    migrateDocNames(to, oldBase, s.sessionId);
    s.folder = want;
  } else if (!from || !fs.existsSync(from)) {
    s.folder = want;
  }
  return s;
}

/** 요약 문서의 frontmatter만 바꾼다. 폴더가 없으면(옮겨졌거나 지워짐) 아무것도 만들지 않는다. */
export function writeFrontmatter(state) {
  if (!state.folder) return;
  const file = summaryPath(state);
  if (!fs.existsSync(path.dirname(file))) return;
  let body = '';
  try {
    body = parseDoc(fs.readFileSync(file, 'utf8')).body;
  } catch { /* 새로 씀 */ }
  fs.writeFileSync(file, stringifyDoc(stateToFrontmatter(state), body));
}
