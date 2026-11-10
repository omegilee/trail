import { issueFromBranch } from './evidence.mjs';

const RANK = { none: 0, issue: 1, branch: 2, committed: 3, 'pr-open': 4, 'pr-merged': 5, 'pr-closed': 0 };
const STATUS_OF = {
  none: 'closed', issue: 'planned', branch: 'in-progress', committed: 'in-progress',
  'pr-open': 'in-progress', 'pr-merged': 'done', 'pr-closed': 'closed',
};
export const STATUSES = ['planned', 'in-progress', 'done', 'closed'];

/**
 * 증거와 work로 stage·status를 정한다 (순수 함수).
 * PR이 있으면 PR 상태가 외부 사실이므로 그대로 따르고, PR이 없으면 stage는 올라가기만 한다.
 */
export function classify(state) {
  const prs = state.work.filter(w => w.pr);
  let stage;
  if (prs.length) {
    const st = prs.map(w => w.prState || 'open');
    if (st.some(x => x === 'open' || x === 'draft' || x === 'unknown')) stage = 'pr-open';
    else if (st.some(x => x === 'merged')) stage = 'pr-merged';
    else stage = 'pr-closed';
  } else {
    const ids = new Set(state.evidence.map(e => e.id));
    const raw = ids.has('E5') || ids.has('E6') ? 'committed'
      : ids.has('E3') ? 'branch'
        : ids.has('E1') || ids.has('E2') ? 'issue' : 'none';
    stage = RANK[raw] >= RANK[state.stage] ? raw : state.stage;
  }
  return { stage, status: STATUS_OF[stage] };
}

function clone(state) {
  return structuredClone(state);
}

function workFor(state, branch) {
  let w = state.work.find(x => x.branch === branch);
  if (!w) {
    w = { branch };
    const issue = issueFromBranch(branch);
    if (issue !== null) w.issue = issue;
    state.work.push(w);
  }
  return w;
}

function currentWork(state) {
  if (state.currentBranch) return workFor(state, state.currentBranch);
  let w = state.work.find(x => !x.branch);
  if (!w) {
    w = {};
    state.work.push(w);
  }
  return w;
}

function recompute(state, now) {
  const { stage, status } = classify(state);
  state.stage = stage;
  if (state.statusSource === 'auto' && state.status !== status) {
    state.status = status;
    state.statusSetAt = now;
  }
  return state;
}

/** SessionStart의 현재 브랜치(E4). work만 채우고 stage는 올리지 않는다. */
export function setBranch(state, branch) {
  const s = clone(state);
  workFor(s, branch);
  s.currentBranch = branch;
  return s;
}

export function applyEvidence(state, evs, now) {
  const s = clone(state);
  for (const e of evs) {
    s.evidence.push({ id: e.id, at: now, value: e.value });
    if (e.branch && e.branch !== 'HEAD') {
      workFor(s, e.branch);
      s.currentBranch = e.branch;
    }
    if (e.issue && !e.branch) {
      const w = currentWork(s);
      if (!w.issue) w.issue = e.issue;
    }
    if (e.pr) {
      const w = currentWork(s);
      if (w.pr && w.pr !== e.pr) {
        s.work.push({ ...(w.branch ? { branch: w.branch } : {}), pr: e.pr, prUrl: e.prUrl, prState: 'open' });
      } else {
        Object.assign(w, { pr: e.pr, prUrl: e.prUrl, prState: w.prState || 'open' });
      }
    }
  }
  if (evs.length && s.statusSource === 'manual') s.newEvidenceAfterManual = true;
  return recompute(s, now);
}

/** @param {Record<number,'open'|'draft'|'merged'|'closed'|'unknown'>} prs */
export function applyPrStates(state, prs, now) {
  const s = clone(state);
  let changed = false;
  for (const w of s.work) {
    const next = w.pr ? prs[w.pr] : undefined;
    if (!next) continue;
    if (next === 'unknown') {
      if (!w.prState) w.prState = 'unknown';
      w.lookup = 'unknown';
      continue;
    }
    delete w.lookup;
    if (w.prState !== next) {
      w.prState = next;
      changed = true;
    }
  }
  if (changed && s.statusSource === 'manual') s.newEvidenceAfterManual = true;
  return recompute(s, now);
}

/** status가 'auto'면 수동 지정을 해제하고 증거로 다시 판정한다. */
export function setManual(state, status, reason, now) {
  const s = clone(state);
  if (status === 'auto') {
    s.statusSource = 'auto';
    s.statusReason = null;
    s.newEvidenceAfterManual = false;
    return recompute(s, now);
  }
  if (!STATUSES.includes(status)) throw new Error(`unknown status: ${status}`);
  Object.assign(s, { status, statusSource: 'manual', statusReason: reason || null, statusSetAt: now, newEvidenceAfterManual: false });
  return s;
}
