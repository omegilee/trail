import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib/config.mjs';
import { findProjectRoot, resolveProjectDir } from './lib/project.mjs';
import { listStates, loadState, withLock } from './lib/state.mjs';
import { parseStatus, setStatus } from './lib/status.mjs';
import { persist, refreshIndex, projectDirFor } from './lib/session.mjs';
import { summaryPath } from './lib/store.mjs';
import { formatEntry, validateRuleId, appendEntry } from './lib/entries.mjs';
import { summarizeSession, hasPending } from './lib/summary.mjs';
import { runExclusive } from './lib/schedule.mjs';
import { listTranscripts, importTranscript, isAntigravityTranscript, sessionIdFromTranscript } from './lib/importer.mjs';
import { STATUS_LABEL } from './lib/index-md.mjs';
import { nowLocal } from './lib/paths.mjs';
import { resolvePeriod } from './lib/retro/period.mjs';
import { generateRetro } from './lib/retro/index.mjs';

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const USAGE = `사용법:
  trail status <계획|진행중|중단|완료|auto> [사유] [--by <호출자>] [--session <ID 앞부분|폴더>]
  trail note <타입> <내용> [--rule <ID>] [--severity <critical|high|medium|low>] [--file <경로>] [--session ...]
  trail summarize [--session ...]
  trail sync [--all | --session <ID 앞부분|폴더>] [--no-summary]
  trail retro [--all] [--week [YYYY-Www] | --month [YYYY-MM] | --last <N>d | --from YYYY-MM-DD --to YYYY-MM-DD] [--no-llm]
  trail init`;

const BOOLEAN_FLAGS = new Set(['all', 'no-summary', 'no-llm']);
/** 값이 있어도 되고 없어도 되는 옵션(값이 없으면 true). */
const OPTIONAL_VALUE_FLAGS = new Set(['week', 'month']);

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && BOOLEAN_FLAGS.has(a.slice(2))) opt[a.slice(2)] = true;
    else if (a.startsWith('--') && OPTIONAL_VALUE_FLAGS.has(a.slice(2)) && (i + 1 >= argv.length || argv[i + 1].startsWith('--'))) opt[a.slice(2)] = true;
    else if (a.startsWith('--') && i + 1 < argv.length) opt[a.slice(2)] = argv[++i];
    else pos.push(a);
  }
  return { pos, opt };
}

function context(cwd) {
  const projectRoot = findProjectRoot(cwd);
  const config = loadConfig(projectRoot);
  // 위치만 계산하고 폴더는 만들지 않는다(기록이 생길 때 만들어짐).
  const projectDir = projectDirFor(projectRoot, config);
  return { projectRoot, config, projectDir };
}

/**
 * --session이 있으면 ID 앞부분·폴더 이름으로, 없으면 SessionStart가 내보낸 TRAIL_SESSION_ID,
 * 그것도 없으면 가장 최근에 활동한 세션.
 */
function findSession(projectDir, ref) {
  const all = listStates();
  const states = all.filter(s => s.projectDir === projectDir);
  if (ref) {
    // 세션 ID는 프로젝트와 상관없이 찾는다(다른 플러그인의 훅이 다른 cwd에서 부를 수 있음). 폴더 이름은 현재 프로젝트에서.
    return all.find(s => s.sessionId === ref)
      || all.find(s => ref.length >= 8 && s.sessionId.startsWith(ref))
      || states.find(s => s.sessionId.startsWith(ref) || (s.folder && path.basename(s.folder) === ref))
      || null;
  }
  // 이 Bash가 속한 세션. cd로 다른 저장소에 들어가 있어도 이 세션을 가리킨다.
  const current = process.env.TRAIL_SESSION_ID && all.find(s => s.sessionId === process.env.TRAIL_SESSION_ID);
  if (current) return current;
  return states
    .sort((a, b) => (b.lastActivity || '').localeCompare(a.lastActivity || ''))[0] || null;
}

const fail = out => ({ code: 1, out });
const NO_SESSION = '활성 세션을 찾지 못했습니다. --session으로 지정하세요.';

async function cmdStatus({ pos, opt }, ctx) {
  const status = parseStatus(pos[1]);
  if (!status) return fail(USAGE);
  const target = findSession(ctx.projectDir, opt.session);
  if (!target) return fail(NO_SESSION);
  const reason = pos.slice(2).join(' ') || null;
  let s;
  await withLock(target.sessionId, async () => {
    const config = loadConfig(target.projectRoot);
    s = persist(setStatus(loadState(target.sessionId), status, reason, opt.by || null, nowLocal(), config.timing), config);
  });
  refreshIndex(target.projectDir);
  const how = status === 'auto' ? '자동 판정으로 되돌렸습니다' : `${STATUS_LABEL[status]}(으)로 지정했습니다`;
  return { code: 0, out: `${how}: ${STATUS_LABEL[s.status]} · ${s.folder}` };
}

async function cmdNote({ pos, opt }, ctx) {
  const type = pos[1];
  const content = pos.slice(2).join(' ');
  if (!type || !content) return fail(USAGE);
  const s = findSession(ctx.projectDir, opt.session);
  if (!s) return fail(NO_SESSION);
  const config = loadConfig(s.projectRoot);
  const def = config.types[type];
  if (!def) return fail(`알 수 없는 타입입니다: ${type}\n사용 가능: ${Object.keys(config.types).join(', ')}`);
  // 자유 서술은 content에 넣는다. 사용자 정의 fields가 있으면 첫 필드에도 넣는다.
  const entry = type === 'rule-violation'
    ? { content, ruleId: opt.rule, severity: opt.severity, file: opt.file }
    : { content, ...(def.fields ? { [def.fields[0]]: content } : {}) };
  let line = formatEntry(type, def, entry, 'manual');
  if (type === 'rule-violation') {
    const v = validateRuleId(opt.rule, config.rules, s.projectRoot);
    if (v) line += ` [${v}]`;
  }
  await withLock(s.sessionId, async () => appendEntry(summaryPath(loadState(s.sessionId)), def.label, line));
  return { code: 0, out: `${def.label}에 추가했습니다: ${line}` };
}

async function cmdSummarize({ opt }, ctx) {
  const s = findSession(ctx.projectDir, opt.session);
  if (!s) return fail(NO_SESSION);
  let ok = false;
  const ran = await runExclusive(s.sessionId, async () => { ok = await summarizeSession(s.sessionId, { full: true }); });
  if (!ran) return fail('이 세션의 요약이 이미 실행 중입니다. 잠시 뒤 다시 실행하세요.');
  const after = loadState(s.sessionId);
  return ok ? { code: 0, out: `요약했습니다: ${after.title} · ${after.folder}` } : fail('요약에 실패했습니다. 요약 문서의 요약: 실패 속성을 확인하세요.');
}

/** 프로젝트에서 요약이 밀린 세션을 차례로 증분 요약한다(Obsidian에서만 볼 때 최신으로 맞추기). */
/**
 * 세션 목록 동기화: Claude Code가 남긴 대화 기록을 훑어 Trail에 없는 세션은 가져오고,
 * 덜 옮겨진 대화는 이어서 옮긴 뒤, 밀린 요약을 갱신한다. Antigravity 세션은 훅이 만든 것만 이어 옮긴다
 * (Antigravity 대화 기록에는 작업 폴더가 없어 새로 가져올 수 없음).
 * --all: 모든 프로젝트, --no-summary: 요약(LLM 호출) 건너뜀.
 */
async function cmdSync({ opt }, ctx) {
  if (opt.session) return syncOne(opt.session, opt, ctx);
  const all = Boolean(opt.all);
  const rootCache = new Map();
  const touched = new Set();
  let created = 0;
  const failed = [];
  const agyFiles = listStates()
    .filter(x => (all || x.projectDir === ctx.projectDir) && isAntigravityTranscript(x.transcriptPath) && fs.existsSync(x.transcriptPath))
    .map(x => x.transcriptPath);
  for (const file of [...listTranscripts(all ? {} : { projectRoot: ctx.projectRoot }), ...agyFiles]) {
    try {
      const r = await importTranscript(file, { rootCache });
      if (!r) continue;
      touched.add(r.projectDir);
      if (r.created) created++;
    } catch (err) {
      failed.push(`${sessionIdFromTranscript(file).slice(0, 8)}: ${err.code || err.message}`);
    }
  }
  for (const dir of touched) refreshIndex(dir);
  let n = 0;
  if (!opt['no-summary']) {
    for (const s of listStates().filter(x => (all || x.projectDir === ctx.projectDir) && hasPending(x))) {
      let ok = false;
      try {
        await runExclusive(s.sessionId, async () => { ok = await summarizeSession(s.sessionId); });
      } catch (err) {
        failed.push(`${s.sessionId.slice(0, 8)}: ${err.code || err.message}`);
      }
      if (ok) n++;
    }
  }
  const failNote = failed.length ? `\n오류로 건너뛴 세션 ${failed.length}개:\n${failed.map(f => `  - ${f}`).join('\n')}` : '';
  const summaryNote = opt['no-summary'] ? '요약은 건너뛰었습니다(--no-summary).' : `밀린 요약 ${n}개를 갱신했습니다.`;
  return { code: 0, out: `새로 가져온 세션 ${created}개, ${summaryNote}${failNote}` };
}

/** Trail 기록이 아직 없는 세션: Claude Code 대화 기록 파일 이름(세션 ID)의 앞부분으로 찾는다. */
function findTranscript(ref) {
  if (ref.length < 8) return null;
  return listTranscripts().find(f => path.basename(f, '.jsonl').startsWith(ref)) || null;
}

/**
 * 세션 하나만 동기화: 새 대화를 대화 문서로 옮기고(Trail에 없으면 가져오고), 밀린 부분만 증분 요약한다.
 */
async function syncOne(ref, opt, ctx) {
  const known = findSession(ctx.projectDir, ref);
  const file = known?.transcriptPath || findTranscript(ref);
  const id = known?.sessionId || (file && path.basename(file, '.jsonl'));
  if (!id) return fail(`세션을 찾지 못했습니다: ${ref}`);
  const notes = [];
  if (file && fs.existsSync(file)) {
    try {
      const r = await importTranscript(file);
      if (r) refreshIndex(r.projectDir);
    } catch (err) {
      notes.push(`대화를 가져오지 못했습니다: ${err.code || err.message}`);
    }
  } else {
    notes.push('대화 기록(Claude Code·Antigravity)이 없어 새 대화는 가져오지 않았습니다.');
  }
  const s = loadState(id);
  if (!s?.folder) return fail(`옮길 대화가 없는 세션입니다: ${id.slice(0, 8)}${notes.length ? `\n${notes.join('\n')}` : ''}`);
  let code = 0;
  if (opt['no-summary']) {
    notes.push('요약은 건너뛰었습니다(--no-summary).');
  } else if (!hasPending(s)) {
    notes.push('밀린 요약이 없습니다.');
  } else {
    let ok = false;
    const ran = await runExclusive(id, async () => { ok = await summarizeSession(id); });
    if (!ran) notes.push('이 세션의 요약이 이미 실행 중입니다.');
    else if (ok) notes.push('밀린 요약을 갱신했습니다.');
    else { notes.push('요약에 실패했습니다. 요약 문서의 요약: 실패 속성을 확인하세요.'); code = 1; }
  }
  const after = loadState(id);
  return { code, out: [`동기화했습니다: ${id.slice(0, 8)} · ${after.folder}`, ...notes].join('\n') };
}

async function cmdRetro({ opt }, ctx) {
  let period;
  try {
    period = resolvePeriod(opt);
  } catch (err) {
    return fail(err.message);
  }
  const scope = opt.all ? 'all' : 'project';
  const r = await generateRetro({ scope, projectDir: ctx.projectDir, config: ctx.config, period, noLlm: Boolean(opt['no-llm']) });
  const where = scope === 'all' ? '전체' : path.basename(ctx.projectDir);
  if (r.empty) return { code: 0, out: `${where} · ${period.title}: 기간 안 세션이 없습니다.` };
  const llm = { ok: '', skipped: '\n헤드라인·한 일·방식 개선은 건너뛰었습니다(--no-llm).', failed: '\nLLM 요약에 실패해 수치와 모음만 썼습니다. 다시 실행하면 새로 만듭니다.' }[r.llm];
  return { code: r.llm === 'failed' ? 1 : 0, out: `회고를 만들었습니다: ${where} · ${period.title} · 세션 ${r.sessions}개\n${r.file}${llm}` };
}

function cmdInit(_args, cwd) {
  const projectRoot = findProjectRoot(cwd);
  const file = path.join(projectRoot, '.claude/trail.yaml');
  if (fs.existsSync(file)) return fail(`이미 있습니다: ${file}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(path.join(pluginRoot, 'templates/trail.yaml'), file);
  return { code: 0, out: `만들었습니다: ${file}` };
}

/** @returns {Promise<{code:number, out:string}>} */
export async function main(argv, cwd) {
  const args = parseArgs(argv);
  const cmd = args.pos[0];
  if (cmd === 'init') return cmdInit(args, cwd);
  const handlers = { status: cmdStatus, note: cmdNote, summarize: cmdSummarize, sync: cmdSync, retro: cmdRetro };
  if (!handlers[cmd]) return fail(USAGE);
  const ctx = context(cwd);
  const byId = Boolean(args.opt.session || process.env.TRAIL_SESSION_ID);
  if (!ctx.config.enabled && !byId) return fail('이 프로젝트는 .claude/trail.yaml에서 Trail이 꺼져 있습니다.');
  return handlers[cmd](args, ctx);
}
