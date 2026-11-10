import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { loadConfig } from './config.mjs';
import { loadState, saveState, withLock, listStates } from './state.mjs';
import { sessionPath, syncFolder, stateToFrontmatter, writeFrontmatter } from './store.mjs';
import { parseDoc, stringifyDoc } from './frontmatter.mjs';
import { formatEntry, validateRuleId, DEFAULT_FIELDS } from './entries.mjs';
import { writeIndex } from './index-md.mjs';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+){0,4}$/;
const MAX = 60000;

function clipTranscript(md) {
  return md.length > MAX ? `${md.slice(0, 10000)}\n\n…(중략)…\n\n${md.slice(-50000)}` : md;
}

export function buildPrompt(transcriptMd, state, types) {
  const typeLines = Object.entries(types).map(([key, def]) => {
    const fields = def.fields || DEFAULT_FIELDS[key] || ['content'];
    return `- ${key} (${def.label}): 필드 ${fields.join(', ')}`;
  }).join('\n');
  const evidence = state.evidence.map(e => `- ${e.id}: ${e.value}`).join('\n') || '- (없음)';
  return `다음은 Claude Code 세션의 대화 기록이다. 세션을 요약해 JSON 하나만 출력하라. 설명·코드블록 없이 JSON만.

형식:
{"title": "한국어 제목(30자 이내)", "slug": "영문 소문자 kebab-case 3~5단어", "summary": "무엇을 요청받아 무엇을 했고 어디까지 됐는지 3~5문장",
 "entries": {"<타입 키>": [{"<필드>": "값"}]}}

타입 (대화에 근거가 있는 항목만, 없으면 빈 배열):
${typeLines}

규칙:
- 대화에 없는 내용을 만들지 말 것.
- rule-violation의 severity는 critical|high|medium|low 중 하나. ruleId는 대화에 명시된 경우에만.
- 세션 상태(완료 여부)는 판단하지 말 것. 아래 증거는 참고용이다.

증거:
${evidence}

대화 기록:
${clipTranscript(transcriptMd)}`;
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

function manualLines(body, label) {
  const lines = body.split('\n');
  const h = lines.findIndex(l => l.trim() === `## ${label}`);
  if (h === -1) return [];
  const out = [];
  for (let i = h + 1; i < lines.length && !lines[i].startsWith('## '); i++) {
    if (lines[i].includes('(source: manual)')) out.push(lines[i]);
  }
  return out;
}

function renderBody(parsed, oldBody, config, projectRoot) {
  let body = `\n# ${parsed.title}\n\n## 요약\n\n${parsed.summary}\n\n`;
  for (const [key, def] of Object.entries(config.types)) {
    const items = Array.isArray(parsed.entries[key]) ? parsed.entries[key] : [];
    const lines = items.filter(x => x && typeof x === 'object').map(entry => {
      let line = formatEntry(key, def, entry, 'llm');
      if (key === 'rule-violation') {
        const v = validateRuleId(entry.ruleId, config.rules, projectRoot);
        if (v) line += ` [${v}]`;
      }
      return line;
    });
    lines.push(...manualLines(oldBody, def.label));
    // 항목이 없는 섹션은 "해당 없음"이므로 쓰지 않는다.
    if (lines.length) body += `## ${def.label}\n\n${lines.join('\n')}\n\n`;
  }
  return body;
}

/** 세션 요약을 만들어 summary.md 본문을 다시 쓴다. 상태(status)는 바꾸지 않는다. */
export async function summarizeSession(sessionId) {
  const first = loadState(sessionId);
  if (!first || !first.folder) return false;
  const config = loadConfig(first.projectRoot);
  let transcript = '';
  try {
    transcript = fs.readFileSync(sessionPath(first, 'transcript.md'), 'utf8');
  } catch { /* 빈 기록 */ }
  const parsed = parseSummaryOutput(await runClaude(buildPrompt(transcript, first, config.types), config.summary.model));

  return withLock(sessionId, async () => {
    let s = loadState(sessionId);
    if (!parsed) {
      s.summary = 'failed';
      writeFrontmatter(s);
      saveState(s);
      return false;
    }
    const oldBody = parseDoc(fs.readFileSync(sessionPath(s, 'summary.md'), 'utf8')).body;
    Object.assign(s, { title: parsed.title, summary: 'done', ...(parsed.slug ? { slug: parsed.slug } : {}) });
    s = syncFolder(s);
    fs.writeFileSync(sessionPath(s, 'summary.md'), stringifyDoc(stateToFrontmatter(s), renderBody(parsed, oldBody, config, s.projectRoot)));
    saveState(s);
    writeIndex(s.projectDir, listStates());
    return true;
  });
}
