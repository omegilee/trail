import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

export const DEFAULT_FIELDS = {
  'rule-violation': ['severity', 'ruleId', 'file', 'content', 'action'],
  improvement: ['target', 'change', 'reason'],
  decision: ['decision', 'alternatives', 'reason'],
  'follow-up': ['task', 'priority', 'issue'],
};

const one = v => (v === undefined || v === null ? '' : String(v).replace(/\s*\n\s*/g, ' ').trim());

/** 섹션 항목 한 줄. 룰 위반은 `- [sev] ruleId · file — content → action (source: x)`. */
export function formatEntry(typeKey, typeDef, entry, source) {
  let text;
  if (typeKey === 'rule-violation') {
    const head = [one(entry.ruleId), one(entry.file)].filter(Boolean).join(' · ');
    const content = one(entry.content);
    text = [head, content].filter(Boolean).join(' — ');
    if (one(entry.action)) text += ` → ${one(entry.action)}`;
    if (one(entry.severity)) text = `[${one(entry.severity)}] ${text}`;
  } else {
    const fields = typeDef?.fields || DEFAULT_FIELDS[typeKey] || ['content'];
    text = fields.map(f => one(entry[f])).filter(Boolean).join(' · ') || one(entry.content);
  }
  return `- ${text} (source: ${source})`;
}

function collectIds(node, out) {
  if (Array.isArray(node)) {
    for (const x of node) collectIds(x, out);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      out.add(k);
      if (k === 'id' && (typeof v === 'string' || typeof v === 'number')) out.add(String(v));
      collectIds(v, out);
    }
  } else if (typeof node === 'string') {
    out.add(node);
  }
}

/**
 * 프로젝트 규칙 설정으로 룰 ID를 검증한다.
 * @returns {null|'invalid'|'unregistered'} null이면 문제 없음(또는 검증할 설정 없음)
 */
export function validateRuleId(ruleId, rules, projectRoot) {
  if (!ruleId || !rules) return null;
  if (rules.id_pattern) {
    try {
      if (!new RegExp(rules.id_pattern).test(ruleId)) return 'invalid';
    } catch { /* 잘못된 정규식은 검증하지 않음 */ }
  }
  if (rules.index) {
    let data;
    try {
      data = YAML.parse(fs.readFileSync(path.resolve(projectRoot, rules.index), 'utf8'));
    } catch {
      return null;
    }
    const ids = new Set();
    collectIds(data, ids);
    if (!ids.has(ruleId)) return 'unregistered';
  }
  return null;
}

/** `## <label>` 섹션 끝에 한 줄을 추가한다. 섹션이 없으면 문서 끝에 만든다. */
export function appendEntry(summaryPath, label, line) {
  const text = fs.readFileSync(summaryPath, 'utf8');
  const lines = text.split('\n');
  const h = lines.findIndex(l => l.trim() === `## ${label}`);
  if (h === -1) {
    fs.writeFileSync(summaryPath, `${text.trimEnd()}\n\n## ${label}\n\n${line}\n`);
    return;
  }
  let end = lines.findIndex((l, i) => i > h && l.startsWith('## '));
  if (end === -1) end = lines.length;
  let k = h;
  for (let i = h + 1; i < end; i++) if (lines[i].trim()) k = i;
  lines.splice(k + 1, 0, ...(k === h ? ['', line] : [line]));
  fs.writeFileSync(summaryPath, lines.join('\n'));
}
