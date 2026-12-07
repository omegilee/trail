import fs from 'node:fs';
import path from 'node:path';
import { listStates } from '../state.mjs';
import { loadConfig } from '../config.mjs';
import { runLLM, callerAgent } from '../llm.mjs';
import { selectSessions, computeStats, collectItems, sessionDigest } from './collect.mjs';
import { renderSection, upsertDoc, renderCustomDoc } from './doc.mjs';
import { weekSlices } from './period.mjs';

const MAX = 55_000;

function statsText(st) {
  const lines = [`세션 ${st.sessions}개, 질문 ${st.questions}개`];
  if (st.topWeekday) lines.push(`가장 활발한 요일 ${st.topWeekday}, 최다 활동 시간대 ${st.topHour}`);
  if (st.byProject.length > 1) lines.push(`프로젝트별: ${st.byProject.map(p => `${p.project} 세션 ${p.sessions}·질문 ${p.questions}`).join(', ')}`);
  return lines.join('\n');
}

const ITEM = "프로젝트 묶음 줄 '- 프로젝트' 아래에 들여쓴 하위 항목 '  - 한 가지 작업 한 문장 [[summary_xxxxxxxx]]'(작업마다 한 줄, 하위 항목이 하나여도 같은 형식)";

/** 한 일 첫머리: 짧은 결론 한 문장과 프로젝트별 흐름 한 줄씩. */
const OVERVIEW = when => `첫 줄은 ${when}의 가장 큰 흐름을 짧은 한 문장으로(여러 프로젝트를 한 문장에 나열하지 않는다), 그 아래 '- 프로젝트: ${when} 흐름 한 줄'(활동한 프로젝트마다 한 줄), 빈 줄.`;

/** 한 일 형식. 월간이면 주차별로 먼저 나눈다. */
function doneFormat(weeks) {
  if (!weeks) return `마크다운(줄바꿈은 \\\\n). ${OVERVIEW('이 기간')} 이어서 ${ITEM}`;
  return `마크다운(줄바꿈은 \\\\n). 월간 요약이므로 주차 문서보다 간략하게 쓴다. ${OVERVIEW('이 달')} 이어서 주차별 묶음. 주차 줄은 아래 주차 링크를 그대로 '- [[2026-11_1주차|1주차 (11-02 ~ 11-08)]]'처럼 쓰고(활동 없는 주차는 생략), 그 아래 프로젝트 묶음 '  - 프로젝트', 그 아래 '    - 그 주의 핵심 작업 한 문장'(작업마다 한 줄). 주차마다 프로젝트별 핵심만 남기고 세부 작업과 세션 위키링크는 쓰지 않는다(세부는 주차 문서에 있다). 세션 기록의 '주차' 값으로 어느 주차에 넣을지 정한다.\\n주차 링크: ${weeks.join(', ')}`;
}

export function buildRetroPrompt({ period, scope, stats, digests, weeks = null }) {
  return `다음은 코딩 에이전트(Claude Code·Antigravity) 세션 기록 요약 모음이다(범위: ${scope}, 기간: ${period.title}). 이 기간의 회고를 JSON 하나만 출력하라. 설명·코드블록 없이 JSON만.

형식:
{"headline": "기간 전체를 짧은 한 문장으로(예: 숫자를 파고, 구조를 읽고, 코드를 뜯었다.)",
 "done": "${doneFormat(weeks)}",
 "improve": "마크다운. 여러 세션에 걸쳐 반복된 룰 위반·실수·작업 방식 문제와 다음에 바꿀 점. 첫 줄은 요약 한 문장, 그 아래 '- 프로젝트: 그 프로젝트의 핵심 문제 한 줄'(문제가 있었던 프로젝트만), 빈 줄. 이어서 묶음 줄 '- 문제 주제' 아래에 들여쓴 하위 항목 '  - 문제: 한 문장 [[summary_xxxxxxxx]]'(사례마다 한 줄)과 '  - 바꿀 점: 한 문장'. 근거가 약하면 빈 문자열"}

규칙:
- 한 주제에 한 문장. 한 문장에 두 가지 이상의 주제(작업·결정·문제)를 넣지 않는다. 주제가 둘이면 항목을 나눈다. 여러 작업을 쉼표나 '~고'로 이어 나열하지 말고 하위 항목으로 줄을 바꿔 쓴다. 위키링크는 그 작업의 근거 세션만 그 줄 끝에 붙인다.
- 간략하게 쓴다. 한 항목에 여러 문장을 잇지 말고 핵심만 남긴다. 세부 수치·커밋·MR 번호·약어 풀이는 결론에 꼭 필요할 때만.
- 수치(세션·질문 수, 요일, 시간대, 프로젝트별)는 별도 표에 있으므로 done에 다시 쓰지 않는다.
- "확인되지 않은 항목", "검증 상태" 같은 단락은 쓰지 않는다.
- 세션 기록에 없는 내용을 만들지 말 것. 위키링크([[...]])는 기록과 이 지시에 있는 것만 그대로 쓴다.
- 작업 상태(완료 여부)는 판단하지 말 것.
- 사실과 해석을 구분하고, 감정 표현·인사·서론·맺음말은 쓰지 않는다. 한글로 쓴다.

수치:
${statsText(stats)}

세션 기록:
${digests.join('\n\n')}`;
}

/** @returns {{headline:string, done:string, improve:string}|null} */
export function parseRetroOutput(text) {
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
  const str = v => (typeof v === 'string' ? v.trim() : '');
  if (!j || (!str(j.headline) && !str(j.done))) return null;
  return { headline: str(j.headline), done: str(j.done), improve: str(j.improve) };
}

function statesFor(scope, projectDir) {
  const all = listStates().filter(s => s.folder);
  if (scope === 'project') return all.filter(s => s.projectDir === projectDir);
  const enabled = new Map();
  return all.filter(s => {
    if (!enabled.has(s.projectRoot)) enabled.set(s.projectRoot, loadConfig(s.projectRoot).enabled);
    return enabled.get(s.projectRoot);
  });
}

/**
 * 회고 하나를 만든다. 기간 안 세션이 없으면 파일을 만들지 않는다.
 * @param {{scope:'project'|'all', projectDir:string, config:object, period:object, noLlm?:boolean, now?:Date}} o
 * @returns {Promise<{empty:true}|{empty:false, file:string, sessions:number, llm:'ok'|'failed'|'skipped'}>}
 */
export async function generateRetro({ scope, projectDir, config, period, noLlm = false, now = new Date() }) {
  const selected = selectSessions(statesFor(scope, projectDir), period)
    .sort((a, b) => (a.state.lastActivity || '').localeCompare(b.state.lastActivity || ''));
  if (!selected.length) return { empty: true };
  const scopeLabel = scope === 'all' ? '전체' : path.basename(projectDir);
  const stats = computeStats(selected, period, now);
  const slices = period.kind === 'month' ? weekSlices(period, now) : null;
  const items = { ...collectItems(selected, config.types, slices), weeks: slices ? slices.map(w => w.link) : [] };

  let text = { llm: 'skipped' };
  if (!noLlm) {
    const cap = Math.max(500, Math.floor(MAX / selected.length));
    const digests = selected.map(e => sessionDigest(e, config.types, cap, slices));
    const parsed = parseRetroOutput(await runLLM(buildRetroPrompt({ period, scope: scopeLabel, stats, digests, weeks: items.weeks.length ? items.weeks : null }), {
      engine: config.retro.engine, agent: callerAgent(), model: config.retro.model, antigravityModel: config.retro.antigravityModel,
    }));
    text = parsed ? { llm: 'ok', ...parsed } : { llm: 'failed' };
  }

  const section = renderSection(period, text, stats, items);
  const dir = path.join(scope === 'all' ? config.storage : projectDir, 'retro');
  fs.mkdirSync(dir, { recursive: true });
  let file;
  if (period.kind === 'custom') {
    file = path.join(dir, `${period.key}.md`);
    fs.writeFileSync(file, renderCustomDoc(period, scopeLabel, section, now));
  } else {
    const monthDir = path.join(dir, period.month);
    fs.mkdirSync(monthDir, { recursive: true });
    file = path.join(monthDir, period.kind === 'week' ? `${period.doc}.md` : 'INDEX.md');
    let old = null;
    try {
      old = fs.readFileSync(file, 'utf8');
    } catch { /* 새 파일 */ }
    fs.writeFileSync(file, upsertDoc(old, period, scopeLabel, section, now));
  }
  return { empty: false, file, sessions: selected.length, llm: text.llm };
}
