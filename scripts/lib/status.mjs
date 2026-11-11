import { nowLocal } from './paths.mjs';

export const STATUSES = ['planned', 'in-progress', 'dropped', 'done'];

const ALIASES = {
  계획: 'planned', 진행중: 'in-progress', 중단: 'dropped', 완료: 'done',
  planned: 'planned', 'in-progress': 'in-progress', dropped: 'dropped', done: 'done', auto: 'auto',
};

/** 한글·영어 상태 값을 내부 값으로. 모르면 null. */
export function parseStatus(input) {
  return typeof input === 'string' ? ALIASES[input.trim()] ?? null : null;
}

const DAY = 86_400_000;
const DEFAULT_TIMING = { idleDropDays: 3, idleDoneDays: 7 };

/**
 * 시간 규칙: 명시적 지정(manual)이 아니면 마지막활동 후 무활동 일수로
 * 완료(≥idleDoneDays) / 중단(≥idleDropDays) / 진행중(기본)을 정한다.
 * @param {Date} now
 */
export function applyTimeRules(state, now, timing = DEFAULT_TIMING) {
  if (state.statusSource === 'manual') return state;
  const idle = (now.getTime() - new Date(state.lastActivity).getTime()) / DAY;
  let next;
  if (Number.isFinite(idle) && idle >= timing.idleDoneDays) {
    next = { status: 'done', statusSource: 'time', statusReason: `${timing.idleDoneDays}일 무활동` };
  } else if (Number.isFinite(idle) && idle >= timing.idleDropDays) {
    next = { status: 'dropped', statusSource: 'time', statusReason: `${timing.idleDropDays}일 무활동` };
  } else {
    next = { status: 'in-progress', statusSource: 'default', statusReason: null };
  }
  if (next.status === state.status && next.statusSource === state.statusSource && next.statusReason === state.statusReason) return state;
  return { ...state, ...next, statusBy: null, statusSetAt: nowLocal(now) };
}

/**
 * 명시적 지정. value가 'auto'면 지정을 해제하고 기본값·시간 규칙으로 다시 정한다.
 * @param {string} now 로컬 시각 문자열
 */
export function setStatus(state, value, reason, by, now, timing = DEFAULT_TIMING) {
  if (value === 'auto') {
    const released = { ...state, statusSource: 'default', statusBy: null, statusReason: null };
    return applyTimeRules({ ...released, status: null }, new Date(now), timing);
  }
  if (!STATUSES.includes(value)) throw new Error(`unknown status: ${value}`);
  return { ...state, status: value, statusSource: 'manual', statusBy: by || null, statusReason: reason || null, statusSetAt: now };
}
