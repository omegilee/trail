import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from './config.mjs';
import { findProjectRoot, resolveProjectDir } from './project.mjs';
import { newState, loadState, saveState, listStates, withLock } from './state.mjs';
import { ensureSessionFolder, syncFolder, writeFrontmatter } from './store.mjs';
import { writeIndex } from './index-md.mjs';
import { nowLocal } from './paths.mjs';

const INTERRUPT_MS = 30 * 60 * 1000;

function git(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).toString();
  } catch {
    return null;
  }
}

export function currentBranch(cwd) {
  const b = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])?.trim();
  return b && b !== 'HEAD' ? b : null;
}

export function defaultBranch(cwd) {
  const ref = git(cwd, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'])?.trim();
  return ref ? ref.replace(/^refs\/remotes\/origin\//, '') : null;
}

export function isDefaultBranch(cwd, branch) {
  const d = defaultBranch(cwd);
  return d ? branch === d : branch === 'main' || branch === 'master';
}

export function uncommittedCount(cwd) {
  const out = git(cwd, ['status', '--porcelain']);
  return out ? out.split('\n').filter(Boolean).length : 0;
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
  });
  return { state, config, created: true };
}

export function projectDirFor(projectRoot, config) {
  return resolveProjectDir(config.storage, config.project || path.basename(projectRoot), projectRoot);
}

/** 세션 상태 없이 cwd만으로 프로젝트 기록 폴더를 정한다. 꺼진 프로젝트면 null. */
export function projectFromCwd(cwd) {
  const projectRoot = findProjectRoot(cwd || process.cwd());
  const config = loadConfig(projectRoot);
  return config.enabled ? { projectRoot, config, projectDir: projectDirFor(projectRoot, config) } : null;
}

/** 폴더 생성·이동, frontmatter, 상태 저장. */
export function persist(state, config) {
  let s = ensureSessionFolder(state, config);
  s = syncFolder(s);
  writeFrontmatter(s);
  saveState(s);
  return s;
}

export function refreshIndex(projectDir) {
  writeIndex(projectDir, listStates());
}

/** 같은 프로젝트에서 SessionEnd 없이 30분 넘게 활동이 없는 다른 세션을 interrupted로 정리한다. */
export async function markInterrupted(projectDir, currentSessionId, now = new Date()) {
  const stale = s => {
    if (!s || s.projectDir !== projectDir || s.sessionId === currentSessionId || s.session !== 'active') return false;
    const last = new Date(s.lastActivity).getTime();
    return !Number.isNaN(last) && now.getTime() - last > INTERRUPT_MS;
  };
  let n = 0;
  for (const candidate of listStates().filter(stale)) {
    await withLock(candidate.sessionId, async () => {
      const s = loadState(candidate.sessionId); // 잠금 안에서 다시 읽어 방금 활동했는지 확인
      if (!stale(s)) return;
      s.session = 'interrupted';
      writeFrontmatter(s);
      saveState(s);
      n++;
    });
  }
  return n;
}

/** interrupted로 표시됐던 세션이 다시 활동하면 active로 되돌린다. 바뀌었으면 true. */
export function reactivate(state) {
  if (state.session !== 'interrupted') return false;
  state.session = 'active';
  return true;
}
