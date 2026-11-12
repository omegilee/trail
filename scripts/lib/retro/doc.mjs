import { parseDoc, stringifyDoc } from '../frontmatter.mjs';
import { nowLocal } from '../paths.mjs';
import { monthRange, ymd } from './period.mjs';

const cell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map(r => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const lastDay = p => ymd(new Date(p.end.getFullYear(), p.end.getMonth(), p.end.getDate() - 1));
const span = p => `${ymd(p.start)} ~ ${lastDay(p)}`;

const LLM_TEXT = {
  failed: 'LLM 요약에 실패했습니다. 같은 명령을 다시 실행하면 새로 만듭니다.',
  skipped: '--no-llm으로 건너뛰었습니다.',
};

function statsMd(st) {
  const out = [table(['항목', '값'], [
    ['세션', st.sessions], ['질문', st.questions],
    ['가장 활발한 요일', st.topWeekday || '-'], ['최다 활동 시간대', st.topHour || '-'],
  ])];
  if (st.missing) out.push(`> 원본 대화 기록이 없는 세션 ${st.missing}개는 질문 수·요일·시간대 계산에서 제외했습니다.`);
  if (st.byProject.length > 1) {
    const pct = q => (st.questions ? `${Math.round((q / st.questions) * 100)}%` : '-');
    out.push(`#### 프로젝트별\n\n${table(['프로젝트', '세션', '질문', '비중'], st.byProject.map(p => [p.project, p.sessions, p.questions, pct(p.questions)]))}`);
  }
  out.push(`#### 추이\n\n${table([st.trendUnit === 'week' ? '주차' : '날짜', '질문'], st.trend.map(t => [t.label, t.questions]))}`);
  if (st.topDays.length) out.push(`질문이 많았던 날: ${st.topDays.map(d => `${d.label} ${d.questions}개`).join(' · ')}`);
  return out.join('\n\n');
}

/**
 * Obsidian 접힌 콜아웃. 세션 묶음 줄 아래 항목을 하위 줄로 두고, 묶음에 주차(week)가 있으면 주차별로 한 단계 더 묶는다.
 * weekOrder: 주차 이름 순서(월간 회고).
 */
function folded(label, groups, weekOrder = []) {
  const count = groups.reduce((n, g) => n + g.lines.length, 0);
  if (!count) return `${label}: 기록된 항목이 없습니다.`;
  const sessionLines = (g, indent) => [`${indent}- ${g.head}`, ...g.lines.map(l => `${indent}  - ${l}`)];
  const lines = weekOrder.length
    ? weekOrder.flatMap(w => {
      const inWeek = groups.filter(g => g.week === w);
      return inWeek.length ? [`- ${w}`, ...inWeek.flatMap(g => sessionLines(g, '  '))] : [];
    })
    : groups.flatMap(g => sessionLines(g, ''));
  return [`> [!note]- ${label} (${count}개)`, ...lines.map(l => `> ${l}`)].join('\n');
}

/**
 * 회고 섹션 하나(시작·끝 표시 포함).
 * @param {{kind:string,key:string,title:string}} period
 * @param {{llm:'ok'|'failed'|'skipped', headline?:string, done?:string, improve?:string}} text
 */
export function renderSection(period, text, stats, items) {
  const llmNote = LLM_TEXT[text.llm];
  const mark = text.llm === 'failed' ? ' llm=failed' : '';
  const parts = [`<!-- trail:${period.kind} ${period.key}${mark} -->\n## ${period.title}`];
  if (text.llm === 'ok' && text.headline) parts.push(`**${text.headline}**`);
  parts.push(`### 한 일\n\n${llmNote || text.done || '기록된 내용이 없습니다.'}`);
  parts.push(`### 수치\n\n${statsMd(stats)}`);
  const weeks = items.weeks || [];
  parts.push(`### 결정 사항 · 후속 작업\n\n${folded('결정 사항', items.decisions, weeks)}\n\n${folded('후속 작업', items.followUps, weeks)}`);
  parts.push(`### 방식 개선\n\n${llmNote || text.improve || '근거가 충분한 개선점이 없습니다.'}`);
  return `${parts.join('\n\n')}\n<!-- /trail:${period.kind} -->\n`;
}

const blockRe = (kind, key) => new RegExp(`<!-- trail:${kind} ${key}(?: [^>]*)? -->[\\s\\S]*?<!-- /trail:${kind} -->\\n?`);

/** 월 파일에 섹션을 넣거나 같은 섹션을 교체한다. 표시 밖 내용은 그대로 둔다. */
export function upsertMonthDoc(text, period, scope, sectionMd, now = new Date()) {
  const { data, body: oldBody } = text ? parseDoc(text) : { data: {}, body: `\n# ${period.month} 회고\n` };
  let body = oldBody;
  const re = blockRe(period.kind, period.key);
  if (re.test(body)) {
    body = body.replace(re, () => sectionMd);
  } else if (period.kind === 'month') {
    const h = /^# .*\n/m.exec(body);
    const at = h ? h.index + h[0].length : 0;
    body = `${body.slice(0, at)}\n${sectionMd}${body.slice(at)}`;
  } else {
    const later = [...body.matchAll(/<!-- trail:week (\S+)[^>]*-->/g)].find(m => m[1] < period.key);
    body = later
      ? `${body.slice(0, later.index)}${sectionMd}\n${body.slice(later.index)}`
      : `${body.trimEnd()}\n\n${sectionMd}`;
  }
  const weeks = [...body.matchAll(/<!-- trail:week \d{4}-(W\d{2})/g)].map(m => m[1]).sort();
  const { start, end } = monthRange(period.month);
  const fm = {
    기간: span({ start, end }), 범위: scope, 주간: weeks,
    월간: /<!-- trail:month /.test(body) ? '완료' : '대기', 생성시각: nowLocal(now),
  };
  return stringifyDoc({ ...fm, ...Object.fromEntries(Object.entries(data).filter(([k]) => !(k in fm))) }, body);
}

/** 직접 지정한 기간의 회고 문서(단독 파일). */
export function renderCustomDoc(period, scope, sectionMd, now = new Date()) {
  return stringifyDoc({ 기간: span(period), 범위: scope, 생성시각: nowLocal(now) }, `\n# 회고 ${span(period)}\n\n${sectionMd}`);
}
