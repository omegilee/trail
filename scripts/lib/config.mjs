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

/**
 * 프로젝트 설정(.claude/trail.yaml)을 기본값과 병합한다.
 * @returns {{enabled:boolean, storage:string, project:string|null,
 *   summary:{mode:'auto'|'manual', model:string},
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
  return {
    enabled: raw.enabled !== false,
    storage,
    project: typeof raw.project === 'string' && raw.project ? raw.project : null,
    summary: {
      mode: summary.mode === 'manual' ? 'manual' : 'auto',
      model: typeof summary.model === 'string' && summary.model ? summary.model : 'claude-haiku-5-5',
    },
    types,
    rules: raw.rules && typeof raw.rules === 'object' ? { ...raw.rules } : {},
  };
}
