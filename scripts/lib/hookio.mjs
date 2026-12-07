import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir } from './paths.mjs';

export function logError(where, err) {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.appendFileSync(path.join(dataDir(), 'trail.log'),
      JSON.stringify({ at: new Date().toISOString(), where, error: String(err?.stack || err) }) + '\n');
  } catch { /* 로그도 실패하면 조용히 넘어감 */ }
}

/**
 * Antigravity 훅 입력(camelCase: conversationId·transcriptPath·cwd·workspacePaths·hookEventName)을
 * Claude Code 훅 입력 모양(session_id·transcript_path·cwd)으로 바꾼다. Claude Code 입력은 그대로 둔다.
 * Antigravity의 PreInvocation은 모델 호출마다 오므로, 질문 직후 첫 호출(invocationNum 0)만 넘기고 나머지는 skip.
 * 작업 폴더가 없으면(워크스페이스 없는 대화) 홈 폴더로 보아 Inbox에 모은다. 훅 프로세스의 cwd는 플러그인 폴더라 쓰지 않는다.
 * @returns {{input: object|null, agent: 'claude'|'antigravity', event: string|null, skip?: boolean}}
 */
export function normalizeHookInput(raw) {
  if (!raw || typeof raw !== 'object') return { input: null, agent: 'claude', event: null };
  if (typeof raw.session_id === 'string') return { input: raw, agent: 'claude', event: raw.hook_event_name || null };
  if (typeof raw.conversationId !== 'string' || !raw.conversationId) return { input: null, agent: 'claude', event: null };
  const event = typeof raw.hookEventName === 'string' ? raw.hookEventName : null;
  const workspace = Array.isArray(raw.workspacePaths) ? raw.workspacePaths.find(p => typeof p === 'string' && p) : null;
  const input = {
    session_id: raw.conversationId,
    transcript_path: typeof raw.transcriptPath === 'string' ? raw.transcriptPath : '',
    cwd: (typeof raw.cwd === 'string' && raw.cwd) || workspace || os.homedir(),
    hook_event_name: event,
    agent: 'antigravity',
  };
  // Trail이 요약·회고용으로 띄운 agy -p 실행(빈 작업 폴더)은 기록하지 않는다.
  const own = path.join(dataDir(), 'llm-workdir');
  const fromTrail = [input.cwd, workspace].some(p => typeof p === 'string' && (p === own || p.startsWith(own + path.sep)));
  const skip = fromTrail || (event === 'PreInvocation' && Number(raw.invocationNum) > 0);
  return { input, agent: 'antigravity', event, skip };
}

/** Antigravity 훅은 stdout에 JSON 응답이 있어야 한다. Stop은 decision이 필수라 멈춤을 허용하는 값을 준다. */
export function antigravityResponse(event) {
  return event === 'Stop' ? { decision: 'stop' } : {};
}

/**
 * 훅 진입점. TRAIL_INTERNAL=1이면 바로 끝내고, stdin JSON을 handler에 넘긴다(Claude Code·Antigravity 공용).
 * 어떤 경우에도 exit 0으로 끝나 세션을 막지 않는다. Antigravity 훅이면 응답 JSON을 출력한다.
 */
export async function runHook(name, handler) {
  // Antigravity용 hooks.json은 `--agy=<이벤트>`를 붙여 부른다. 입력을 못 읽어도 응답 JSON은 내야 하기 때문.
  const flag = process.argv.find(a => a.startsWith('--agy='));
  let agy = flag ? flag.slice('--agy='.length) : null;
  try {
    const raw = process.env.TRAIL_INTERNAL === '1' ? null : JSON.parse(fs.readFileSync(0, 'utf8'));
    const { input, agent, event, skip } = normalizeHookInput(raw);
    if (agent === 'antigravity' && event) agy = event;
    if (input && !skip) await handler(input);
  } catch (err) {
    logError(name, err);
  }
  if (agy !== null) process.stdout.write(JSON.stringify(antigravityResponse(agy)) + '\n');
  process.exit(0);
}
