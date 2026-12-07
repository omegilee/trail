import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { expandHome } from './paths.mjs';

export const DEFAULT_TYPES = {
  'rule-violation': { label: '룰 위반' },
  improvement: { label: '개선 내용' },
  decision: { label: '결정 사항' },
  'follow-up': { label: '후속 작업' },
};

function readProjectConfig(projectRoot) {
  const file = path.join(projectRoot, '.claude/trail.yaml');
  try {
    const data = YAML.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

// model은 claude용, antigravityModel은 agy용 요약 모델(둘 다 각 CLI에서 가장 가벼운 단계).
const DEFAULTS = { model: 'claude-haiku-5-5', antigravityModel: 'gemini-4-neon-low', intervalMinutes: 10, mode: 'auto', idleDropDays: 3, idleDoneDays: 7 };
const OPTION_KEYS = ['SUMMARY_MODEL', 'SUMMARY_INTERVAL_MINUTES', 'SUMMARY_MODE', 'IDLE_DROP_DAYS', 'IDLE_DONE_DAYS'];

/** 전역 설정: 훅에는 CLAUDE_PLUGIN_OPTION_*, CLI(Bash)에는 SessionStart가 내보낸 TRAIL_OPT_*. */
function globalOption(key) {
  const v = process.env[`CLAUDE_PLUGIN_OPTION_${key}`] ?? process.env[`TRAIL_OPT_${key}`];
  return v === undefined || v === '' ? undefined : v;
}

/** SessionStart가 CLAUDE_ENV_FILE로 CLI에 넘길 전역 설정 맵. */
export function globalOptionEnv() {
  const out = {};
  for (const k of OPTION_KEYS) {
    const v = process.env[`CLAUDE_PLUGIN_OPTION_${k}`];
    if (v !== undefined && v !== '') out[`TRAIL_OPT_${k}`] = v;
  }
  return out;
}

const positive = v => {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const nonEmpty = v => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const mode = v => (v === 'auto' || v === 'manual' ? v : undefined);
const engine = v => (v === 'auto' || v === 'claude' || v === 'antigravity' ? v : undefined);

/** 프로젝트 값 → 전역 값 → 기본값 순으로, 유효한 첫 값을 고른다. */
function pick(check, projectValue, globalKey, fallback) {
  return check(projectValue) ?? check(globalOption(globalKey)) ?? fallback;
}

/**
 * 프로젝트 설정(.claude/trail.yaml)을 전역 설정·기본값과 병합한다.
 * @returns {{enabled:boolean, storage:string, project:string|null,
 *   summary:{mode:'auto'|'manual', model:string, intervalMinutes:number, engine:'auto'|'claude'|'antigravity', antigravityModel:string},
 *   timing:{idleDropDays:number, idleDoneDays:number},
 *   retro:{model:string, engine:'auto'|'claude'|'antigravity', antigravityModel:string},
 *   types:Record<string,{label:string, fields?:string[]}>,
 *   rules:{id_pattern?:string, index?:string}}}
 */
export function loadConfig(projectRoot) {
  const raw = readProjectConfig(projectRoot);
  const storageRaw = typeof raw.storage === 'string' && raw.storage ? expandHome(raw.storage) : expandHome('~/trail');
  const storage = path.isAbsolute(storageRaw) ? storageRaw : path.join(projectRoot, storageRaw);

  const types = { ...DEFAULT_TYPES };
  if (raw.types && typeof raw.types === 'object') {
    for (const [key, def] of Object.entries(raw.types)) {
      if (!def || typeof def !== 'object') continue;
      types[key] = { ...(types[key] || {}), ...def, label: def.label || types[key]?.label || key };
    }
  }

  const summary = raw.summary && typeof raw.summary === 'object' ? raw.summary : {};
  const timing = raw.timing && typeof raw.timing === 'object' ? raw.timing : {};
  const retro = raw.retro && typeof raw.retro === 'object' ? raw.retro : {};
  const summaryModel = pick(nonEmpty, summary.model, 'SUMMARY_MODEL', DEFAULTS.model);
  const summaryEngine = engine(summary.engine) ?? 'auto';
  const summaryAgyModel = nonEmpty(summary.antigravity_model) ?? DEFAULTS.antigravityModel;
  return {
    enabled: raw.enabled !== false,
    storage,
    project: typeof raw.project === 'string' && raw.project ? raw.project : null,
    summary: {
      mode: pick(mode, summary.mode, 'SUMMARY_MODE', DEFAULTS.mode),
      model: summaryModel,
      intervalMinutes: pick(positive, summary.interval_minutes, 'SUMMARY_INTERVAL_MINUTES', DEFAULTS.intervalMinutes),
      engine: summaryEngine,
      antigravityModel: summaryAgyModel,
    },
    timing: {
      idleDropDays: pick(positive, timing.idle_drop_days, 'IDLE_DROP_DAYS', DEFAULTS.idleDropDays),
      idleDoneDays: pick(positive, timing.idle_done_days, 'IDLE_DONE_DAYS', DEFAULTS.idleDoneDays),
    },
    retro: {
      model: nonEmpty(retro.model) ?? summaryModel,
      engine: engine(retro.engine) ?? summaryEngine,
      antigravityModel: nonEmpty(retro.antigravity_model) ?? summaryAgyModel,
    },
    types,
    rules: raw.rules && typeof raw.rules === 'object' ? { ...raw.rules } : {},
  };
}
