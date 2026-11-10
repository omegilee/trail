import fs from 'node:fs';
import path from 'node:path';
import { parseDoc, stringifyDoc } from './frontmatter.mjs';

const MAX_TITLE = 60;

/** 파일 이름에 못 쓰는 문자·제어 문자·앞쪽 점을 없애고 60자로 자른다. */
function safeTitle(t) {
  const clean = String(t || '').replace(/[\/\\:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').trim();
  return [...clean].slice(0, MAX_TITLE).join('').trim();
}

/**
 * 세션 폴더·파일 이름: `<세션 제목>_<세션ID 앞 8자리>`.
 * 제목은 사이드바와 같은 앱 제목(custom-title) > 자동 제목(ai-title) > 요약 제목 > "제목 없음".
 */
export function displayName(state) {
  const title = safeTitle(state.customTitle) || safeTitle(state.aiTitle) || safeTitle(state.title) || '제목 없음';
  return `${title}_${state.sessionId.slice(0, 8)}`;
}

const summaryName = base => `${base}.md`;
const transcriptName = base => `${base}_원문.md`;

/**
 * 요약 전 본문. 섹션은 항목이 생길 때만 만든다(/trail:note나 요약 단계에서 appendEntry가 생성).
 * @param {Record<string,{label:string}>} [_types] 호환을 위해 받지만 쓰지 않음
 */
export function summarySkeleton(_types) {
  return '\n# (요약 전)\n';
}

const LABELS = {
  session: { active: '진행중', ended: '종료됨', interrupted: '중단됨' },
  status: { planned: '계획', 'in-progress': '진행중', done: '완료', closed: '종료' },
  stage: {
    none: '없음', issue: '이슈', branch: '브랜치', committed: '커밋',
    'pr-open': 'PR 열림', 'pr-merged': 'PR 병합', 'pr-closed': 'PR 닫힘',
  },
  statusSource: { auto: '자동', manual: '수동' },
  summary: { pending: '대기', done: '완료', failed: '실패', stale: '재작성 대기' },
  prState: { open: '열림', draft: '초안', merged: '병합됨', closed: '닫힘', unknown: '확인불가' },
};

const label = (kind, v) => (v == null ? null : LABELS[kind][v] ?? v);
const uniq = xs => [...new Set(xs)];

/** 증거 시각: 세션 시작일과 같은 날이면 `HH:mm`, 아니면 `YYYY-MM-DD HH:mm`. */
function evidenceTime(at, startedAt) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(at)) return at;
  return at.slice(0, 10) === startedAt.slice(0, 10) ? at.slice(11, 16) : `${at.slice(0, 10)} ${at.slice(11, 16)}`;
}

/**
 * 내부 상태를 summary.md 속성(frontmatter)으로 옮긴다.
 * Obsidian 속성 패널이 표시할 수 있게 이름·값은 한글, 값은 문자열·숫자·날짜·문자열 목록만 쓴다(중첩 객체 없음).
 */
export function stateToFrontmatter(s) {
  return {
    세션ID: s.sessionId,
    프로젝트: path.basename(s.projectDir),
    시작: s.startedAt,
    종료: s.session === 'active' ? null : s.lastActivity,
    세션: label('session', s.session),
    종료사유: s.endReason,
    상태: label('status', s.status),
    단계: label('stage', s.stage),
    판정: label('statusSource', s.statusSource),
    판정사유: s.statusReason,
    판정시각: s.statusSetAt,
    미커밋: s.uncommitted,
    요약: label('summary', s.summary),
    브랜치: uniq(s.work.filter(w => w.branch).map(w => w.branch)),
    이슈: uniq(s.work.filter(w => w.issue).map(w => `#${w.issue}`)),
    PR: uniq(s.work.filter(w => w.pr).map(w => (w.prState ? `#${w.pr} ${label('prState', w.prState)}` : `#${w.pr}`))),
    증거: s.evidence.map(e => `${e.id} ${evidenceTime(e.at, s.startedAt)} ${e.value}`),
  };
}

/** 요약 문서 경로: `<폴더>/<폴더 이름>.md` (Obsidian에서 이 이름이 문서 제목으로 보임) */
export function summaryPath(state) {
  return path.join(state.projectDir, state.folder, summaryName(path.basename(state.folder)));
}

/** 대화 원문 경로: `<폴더>/<폴더 이름>_원문.md` */
export function transcriptFilePath(state) {
  return path.join(state.projectDir, state.folder, transcriptName(path.basename(state.folder)));
}

/** 세션 폴더가 없으면 `<상태>/<제목_ID>/`에 요약·원문 문서를 만든다. */
export function ensureSessionFolder(state, config) {
  const s = { ...state };
  if (s.folder && fs.existsSync(path.join(s.projectDir, s.folder))) return s;
  s.folder = path.join(s.status, displayName(s));
  fs.mkdirSync(path.join(s.projectDir, s.folder), { recursive: true });
  if (!fs.existsSync(summaryPath(s))) fs.writeFileSync(summaryPath(s), stringifyDoc(stateToFrontmatter(s), summarySkeleton(config.types)));
  if (!fs.existsSync(transcriptFilePath(s))) fs.writeFileSync(transcriptFilePath(s), '# 대화 원문\n\n');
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
  if (s.folder === want) return s;
  const from = s.folder ? path.join(s.projectDir, s.folder) : null;
  const to = path.join(s.projectDir, want);
  if (from && fs.existsSync(from) && !fs.existsSync(to)) {
    const oldBase = path.basename(s.folder);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    const base = path.basename(want);
    renameIfPresent(to, [summaryName(oldBase), 'summary.md'], summaryName(base));
    renameIfPresent(to, [transcriptName(oldBase), 'transcript.md'], transcriptName(base));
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
