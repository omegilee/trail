import path from 'node:path';
import { loadConfig } from './config.mjs';
import { findProjectRoot, resolveProjectDir } from './project.mjs';
import { newState, loadState, saveState, listStates, withLock } from './state.mjs';
import { ensureSessionFolder, syncFolder, writeFrontmatter } from './store.mjs';
import { writeIndex } from './index-md.mjs';
import { applyTimeRules } from './status.mjs';
import { hasPending } from './summary.mjs';
import { hasLiveSchedule, runSummaryNow } from './schedule.mjs';

const MAX_CATCH_UP = 3;
import { nowLocal } from './paths.mjs';
import { logError } from './hookio.mjs';
import fs from 'node:fs';
import { transcriptFilePath } from './store.mjs';

/**
 * v1 세션 이전 마무리: 요약이 끝나 있던 세션은 지금 원문까지 반영된 것으로 보고(업그레이드 직후 대량 재요약 방지),
 * 이전 표시를 지운다.
 */
function finishV1Migration(s) {
  const out = { ...s };
  if (out.v1SummaryDone) {
    try {
      out.summarizedMdBytes = fs.statSync(transcriptFilePath(out)).size;
    } catch { /* 원문 없음 */ }
  }
  delete out.migratedFromV1;
  delete out.v1SummaryDone;
  return out;
}

/**
 * 훅 입력으로 세션 상태와 설정을 연다. 설정에서 꺼진 프로젝트면 null.
 * 기존 상태가 있으면 그 프로젝트 루트를 다시 쓰고(git 호출 생략), 없으면 create일 때만 새로 만든다.
 * @returns {{state: import('./state.mjs').State, config: ReturnType<typeof loadConfig>, created: boolean}|null}
 */
export function openSession(input, { create = true } = {}) {
  const existing = loadState(input.session_id);
  const projectRoot = existing?.projectRoot || findProjectRoot(input.cwd || process.cwd());
  const config = loadConfig(projectRoot);
  if (!config.enabled) return null;
  if (existing) return { state: existing, config, created: false };
  if (!create) return null;
  const projectDir = projectDirFor(projectRoot, config);
  const state = newState({
    sessionId: input.session_id, projectRoot, projectDir, startedAt: nowLocal(), transcriptPath: input.transcript_path,
    agent: input.agent === 'antigravity' ? 'antigravity' : 'claude',
  });
  return { state, config, created: true };
}

export function projectDirFor(projectRoot, config) {
  return resolveProjectDir(config.storage, config.project || path.basename(projectRoot), projectRoot, { claim: false });
}

/** 세션 상태 없이 cwd만으로 프로젝트 기록 폴더를 정한다. 꺼진 프로젝트면 null. */
export function projectFromCwd(cwd) {
  const projectRoot = findProjectRoot(cwd || process.cwd());
  const config = loadConfig(projectRoot);
  return config.enabled ? { projectRoot, config, projectDir: projectDirFor(projectRoot, config) } : null;
}

/** 폴더 생성·이동, frontmatter, 상태 저장. */
export function persist(state, config) {
  // 폴더가 아직 없으면(대화 전) 내부 상태만 저장한다. 폴더는 captureTranscript가 대화가 생길 때 만든다.
  let s = state;
  if (s.folder) {
    s = syncFolder(ensureSessionFolder(s, config));
    writeFrontmatter(s);
  }
  saveState(s);
  return s;
}

export function refreshIndex(projectDir) {
  writeIndex(projectDir, listStates());
}

/**
 * 같은 프로젝트의 세션들에 시간 규칙(3일 중단·7일 완료)을 적용하고 폴더를 맞춘다.
 * 명시적으로 지정한 상태는 건드리지 않는다. 바뀐 세션 수를 돌려준다.
 */
export async function sweepProject(projectDir, timing, now = new Date()) {
  let n = 0;
  for (const candidate of listStates().filter(s => s.projectDir === projectDir && s.folder)) {
    try {
      await withLock(candidate.sessionId, async () => {
        const s = loadState(candidate.sessionId);
        if (!s) return;
        const next = applyTimeRules(s, now, timing);
        if (next === s && !s.migratedFromV1) return;
        let moved = syncFolder(next);
        if (moved.migratedFromV1) moved = finishV1Migration(moved);
        writeFrontmatter(moved);
        saveState(moved);
        n++;
      });
    } catch (err) {
      logError('sweep', err); // 다른 세션의 잠금이 남아 있어도 시작 처리를 계속한다
    }
  }
  return n;
}

/**
 * 같은 프로젝트에서 요약이 밀린 세션(반영 안 된 원문 있음, 살아 있는 예약 없음)을 바로 요약한다.
 * 예약 프로세스가 앱 종료 등으로 사라졌거나 종료 신호가 없었던 경우를 처리한다.
 */
export function catchUpPending(projectDir) {
  let n = 0;
  for (const s of listStates()) {
    if (s.projectDir !== projectDir || !hasPending(s)) continue;
    if (loadConfig(s.projectRoot).summary.mode === 'manual') continue;
    if (hasLiveSchedule(s)) continue;
    if (n >= MAX_CATCH_UP) break; // 한 번에 너무 많은 요약을 띄우지 않음(나머지는 다음 시작 때)
    runSummaryNow(s.sessionId);
    n++;
  }
  return n;
}
