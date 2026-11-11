import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { loadConfig } from './config.mjs';
import { loadState, saveState, withLock, listStates } from './state.mjs';
import { summaryPath, transcriptFilePath, syncFolder, stateToFrontmatter, writeFrontmatter } from './store.mjs';
import { parseDoc, stringifyDoc } from './frontmatter.mjs';
import { formatEntry, validateRuleId, DEFAULT_FIELDS } from './entries.mjs';
import { writeIndex } from './index-md.mjs';
import { nowLocal } from './paths.mjs';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+){0,4}$/;
const MAX = 60000;

function clip(md) {
  return md.length > MAX ? `${md.slice(0, 10000)}\n\n…(중략)…\n\n${md.slice(-50000)}` : md;
}

function typeLines(types) {
  return Object.entries(types).map(([key, def]) => {
    const fields = def.fields || DEFAULT_FIELDS[key] || ['content'];
    return `- ${key} (${def.label}): 필드 ${fields.join(', ')}`;
  }).join('\n');
}

const FORMAT = `형식:
{"title": "한국어 제목(30자 이내)", "summary": "무엇을 요청받아 무엇을 했고 어디까지 됐는지 3~5문장",
 "entries": {"<타입 키>": [{"<필드>": "값"}]}}`;

const RULES = `- 대화에 없는 내용을 만들지 말 것.
- rule-violation의 severity는 critical|high|medium|low 중 하나. ruleId는 대화에 명시된 경우에만.
- 작업 상태(완료 여부)는 판단하지 말 것.
- 값이 없는 필드는 넣지 말 것. "언급되지 않음", "없음", "N/A" 같은 채움 문구를 쓰지 말 것.`;

/** 원문 전체로 처음부터 요약한다(/trail:summarize). */
export function buildFullPrompt(transcriptMd, types) {
  return `다음은 Claude Code 세션의 대화 기록이다. 세션을 요약해 JSON 하나만 출력하라. 설명·코드블록 없이 JSON만.

${FORMAT}

타입 (대화에 근거가 있는 항목만, 없으면 빈 배열):
${typeLines(types)}

규칙:
${RULES}

대화 기록:
${clip(transcriptMd)}`;
}

/**
 * 이전 요약·기존 항목에 새 대화만 더해 갱신한다.
 * entries는 섹션별 LLM 항목 "전체 목록"을 돌려받는다(기존 항목 유지, 겹치면 합치거나 축약).
 */
export function buildIncrementalPrompt({ previousSummary, existingItems, newTranscript, types }) {
  const existing = Object.entries(types).map(([key, def]) => {
    const lines = existingItems[def.label] || [];
    return lines.length ? `### ${key} (${def.label})\n${lines.join('\n')}` : null;
  }).filter(Boolean).join('\n\n') || '(없음)';
  return `다음은 Claude Code 세션 요약의 현재 상태와, 그 뒤에 새로 오간 대화다. 요약을 갱신해 JSON 하나만 출력하라. 설명·코드블록 없이 JSON만.

${FORMAT}

타입:
${typeLines(types)}

규칙:
${RULES}
- summary는 이전 요약에 새 대화를 반영해 다시 쓴다.
- entries는 타입별 항목 전체 목록이다. 기존 항목을 빼지 말 것. 같은 주제를 이어서 주고받아 겹치는 항목은 하나로 합치거나 축약해도 된다. 새 대화에서 타입에 해당하는 내용이 나오면 추가한다.
- (source: manual) 항목은 사람이 직접 남긴 것이므로 entries에 넣지 말 것(그대로 보존된다).

이전 요약:
${previousSummary || '(없음)'}

기존 항목:
${existing}

새 대화:
${clip(newTranscript)}`;
}

/** @returns {{title:string, slug:string|null, summary:string, entries:Record<string, object[]>}|null} */
export function parseSummaryOutput(text) {
  if (typeof text !== 'string') return null;
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a === -1 || b <= a) return null;
  let j;
  try {
    j = JSON.parse(text.slice(a, b + 1));
  } catch {
    return null;
  }
  if (!j || typeof j.title !== 'string' || !j.title.trim()) return null;
  return {
    title: j.title.trim(),
    slug: typeof j.slug === 'string' && SLUG.test(j.slug) ? j.slug : null,
    summary: typeof j.summary === 'string' ? j.summary.trim() : '',
    entries: j.entries && typeof j.entries === 'object' ? j.entries : {},
  };
}

function runClaude(prompt, model) {
  return new Promise(resolve => {
    // 도구 없이, 세션 기록을 남기지 않고 실행한다.
    const child = execFile('claude', ['-p', '--model', model, '--no-session-persistence', '--tools', ''], {
      cwd: os.tmpdir(), timeout: 180000, maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, TRAIL_INTERNAL: '1' },
    }, (err, stdout) => resolve(err ? null : stdout));
    child.stdin.end(prompt);
  });
}

function sectionLines(body, heading) {
  const lines = body.split('\n');
  const h = lines.findIndex(l => l.trim() === `## ${heading}`);
  if (h === -1) return [];
  const out = [];
  for (let i = h + 1; i < lines.length && !lines[i].startsWith('## '); i++) out.push(lines[i]);
  return out;
}

const manualLines = (body, label) => sectionLines(body, label).filter(l => l.includes('(source: manual)'));
const llmLines = (body, label) => sectionLines(body, label).filter(l => l.startsWith('- ') && !l.includes('(source: manual)'));
const previousSummary = body => sectionLines(body, '요약').join('\n').trim();

function fileSize(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/** 요약에 반영되지 않은 원문이 있는가. */
export function hasPending(state) {
  if (!state?.folder) return false;
  return fileSize(transcriptFilePath(state)) > (state.summarizedMdBytes || 0);
}

function readRange(file, from, to) {
  if (to <= from) return '';
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(to - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

// LLM이 지시를 어기고 빈 필드를 채움 문구로 채운 경우를 걸러 낸다.
const PLACEHOLDER = /^(없음|해당\s?없음|n\/a|none|-|(대화에\s?)?(언급|명시)(되지|된\s?(것|내용|이유)?\s?)?\s?(않음|없음))$/i;
function dropPlaceholders(entry) {
  return Object.fromEntries(Object.entries(entry).filter(([, v]) => !(typeof v === 'string' && PLACEHOLDER.test(v.trim()))));
}

function renderBody(parsed, oldBody, config, projectRoot) {
  let body = `\n# ${parsed.title}\n\n## 요약\n\n${parsed.summary}\n\n`;
  for (const [key, def] of Object.entries(config.types)) {
    const items = Array.isArray(parsed.entries[key]) ? parsed.entries[key] : [];
    const fresh = items.filter(x => x && typeof x === 'object').map(dropPlaceholders)
      .filter(e => Object.entries(e).some(([k, v]) => k !== 'severity' && typeof v === 'string' && v.trim()));
    const llm = fresh.map(entry => {
      let line = formatEntry(key, def, entry, 'llm');
      if (key === 'rule-violation') {
        const v = validateRuleId(entry.ruleId, config.rules, projectRoot);
        if (v) line += ` [${v}]`;
      }
      return line;
    });
    // 증분 결과에 이 섹션이 없거나 비어 있으면 기존 LLM 항목을 그대로 둔다(작은 모델이 새 항목만 돌려주는 경우 대비).
    const lines = llm.length ? llm : llmLines(oldBody, def.label);
    lines.push(...manualLines(oldBody, def.label));
    // 항목이 없는 섹션은 "해당 없음"이므로 쓰지 않는다.
    if (lines.length) body += `## ${def.label}\n\n${lines.join('\n')}\n\n`;
  }
  return body;
}

/**
 * 요약 문서를 갱신한다. 기본은 증분(마지막 반영 이후 원문만), full이면 원문 전체로 다시 쓴다.
 * 상태(status)는 바꾸지 않는다. 새 원문이 없으면 LLM을 부르지 않고 true.
 */
export async function summarizeSession(sessionId, { full = false } = {}) {
  // Stop 훅이 원문을 덧붙이는 중간을 읽지 않도록 잠금 안에서 상태와 원문 크기를 함께 잡는다.
  const { first, upTo } = await withLock(sessionId, async () => {
    const st = loadState(sessionId);
    return { first: st, upTo: st?.folder ? fileSize(transcriptFilePath(st)) : 0 };
  });
  if (!first || !first.folder) return false;
  const config = loadConfig(first.projectRoot);
  const transcriptFile = transcriptFilePath(first);
  const from = full ? 0 : Math.min(first.summarizedMdBytes || 0, upTo);
  if (!full && upTo <= from) return true;
  let body = '';
  try {
    body = parseDoc(fs.readFileSync(summaryPath(first), 'utf8')).body;
  } catch { /* 문서 없음 */ }
  const chunk = readRange(transcriptFile, from, upTo);
  const prompt = full || from === 0
    ? buildFullPrompt(chunk, config.types)
    : buildIncrementalPrompt({
      previousSummary: previousSummary(body),
      existingItems: Object.fromEntries(Object.values(config.types).map(d => [d.label, llmLines(body, d.label)])),
      newTranscript: chunk,
      types: config.types,
    });
  const parsed = parseSummaryOutput(await runClaude(prompt, config.summary.model));

  return withLock(sessionId, async () => {
    let s = loadState(sessionId);
    if (!parsed) {
      s.summary = 'failed';
      writeFrontmatter(s);
      saveState(s);
      return false;
    }
    const oldBody = parseDoc(fs.readFileSync(summaryPath(s), 'utf8')).body;
    Object.assign(s, { title: parsed.title, summary: 'done', summaryAt: nowLocal(), summarizedMdBytes: upTo });
    s = syncFolder(s); // 앱 제목이 없으면 요약 제목으로 이름이 바뀜
    fs.writeFileSync(summaryPath(s), stringifyDoc(stateToFrontmatter(s), renderBody(parsed, oldBody, config, s.projectRoot)));
    saveState(s);
    writeIndex(s.projectDir, listStates());
    return true;
  });
}
