import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { dataDir } from './paths.mjs';
import { logError } from './hookio.mjs';
import { isAntigravityTranscript } from './transcript.mjs';

/**
 * 요약·회고를 만드는 LLM 실행기. Claude Code 세션은 `claude -p`, Antigravity 세션은 `agy -p`가 기본이고,
 * 그 CLI가 없으면 다른 쪽으로 대신 실행한다(engine: auto). 설정에서 하나로 고정할 수 있다.
 */
export const ENGINES = ['claude', 'antigravity'];
const BIN = { claude: 'claude', antigravity: 'agy' };
const TIMEOUT_MS = 180_000;

/** 실행 파일을 PATH와 흔한 설치 위치(~/.local/bin 등)에서 찾는다. 앱이 띄운 훅은 PATH가 짧을 수 있다. */
export function findBinary(name, env = process.env) {
  const dirs = [...(env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const d of dirs) {
    if (!d) continue;
    const p = path.join(d, name);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch { /* 없음 */ }
  }
  return null;
}

/** 세션을 만든 에이전트. 예전 상태(agent 없음)는 대화 기록 경로로 판단한다. */
export function sessionAgent(state) {
  if (state?.agent === 'antigravity' || state?.agent === 'claude') return state.agent;
  return isAntigravityTranscript(state?.transcriptPath) ? 'antigravity' : 'claude';
}

/** 지금 CLI를 부른 에이전트(Antigravity 스킬은 TRAIL_AGENT=antigravity를 붙여 부른다). */
export function callerAgent(env = process.env) {
  return env.TRAIL_AGENT === 'antigravity' ? 'antigravity' : 'claude';
}

/**
 * 실행할 엔진을 고른다. setting이 claude·antigravity면 그것만, auto면 agent 쪽을 먼저 찾고 없으면 다른 쪽.
 * @returns {{engine:'claude'|'antigravity', bin:string|null}}
 */
export function pickEngine(setting, agent, find = findBinary) {
  const order = ENGINES.includes(setting) ? [setting]
    : agent === 'antigravity' ? ['antigravity', 'claude'] : ['claude', 'antigravity'];
  for (const engine of order) {
    const bin = find(BIN[engine]);
    if (bin) return { engine, bin };
  }
  return { engine: order[0], bin: null };
}

/** LLM CLI를 돌리는 빈 작업 폴더. 이 폴더에서 열린 세션은 Trail 훅이 기록하지 않는다. */
export function llmWorkDir() {
  const dir = path.join(dataDir(), 'llm-workdir');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function run(bin, args, { input, label }) {
  return new Promise(resolve => {
    const child = execFile(bin, args, {
      cwd: llmWorkDir(), timeout: TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, TRAIL_INTERNAL: '1' },
    }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      // 실패 이유(로그인 만료 등)는 CLI가 stdout·stderr에 남기므로 함께 기록한다.
      const why = err.killed ? `시간 초과(${err.signal || 'killed'})` : `종료 코드 ${err.code}`;
      const out = `${stdout || ''}\n${stderr || ''}`.trim().slice(0, 500);
      logError(label.split(' ')[0], `${label} 실패: ${why}${out ? `\n${out}` : ''}`);
      resolve(null);
    });
    child.stdin.end(input ?? '');
  });
}

const AGY_DATA_DIRS = ['antigravity-cli', 'antigravity', 'antigravity-ide'];

/**
 * Trail이 요약·회고용으로 만든 agy 대화를 지운다(대화 목록과 brain/<ID> 폴더). 실패해도 무시한다.
 * ID는 방금 받은 응답의 conversation_id만 쓰므로 사용자 대화는 건드리지 않는다.
 */
export function cleanAgyConversation(bin, id) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{8,}$/i.test(id)) return Promise.resolve(false);
  return new Promise(resolve => {
    const child = execFile(bin, ['conversations', 'clean', '--yes', id], { cwd: llmWorkDir(), timeout: 20_000, env: { ...process.env, TRAIL_INTERNAL: '1' } }, err => {
      if (err) {
        logError('agy', `Trail이 만든 대화 ${id} 정리 실패: ${err.message}`);
        return resolve(false);
      }
      for (const d of AGY_DATA_DIRS) {
        try {
          fs.rmSync(path.join(os.homedir(), '.gemini', d, 'brain', id), { recursive: true, force: true });
        } catch { /* 없음 */ }
      }
      resolve(true);
    });
    child.stdin.end();
  });
}

/** `agy -p --output-format json`의 응답 봉투에서 본문과 대화 ID를 꺼낸다. 실패 상태면 error. */
export function unwrapAgyOutput(stdout) {
  if (typeof stdout !== 'string') return null;
  const text = stdout.trim();
  let env;
  try {
    env = JSON.parse(text);
  } catch {
    // 봉투가 아니면(여러 줄 등) 마지막 JSON 줄을 찾는다.
    const line = text.split('\n').reverse().find(l => l.trim().startsWith('{') && l.includes('"response"'));
    try {
      env = line ? JSON.parse(line) : null;
    } catch {
      env = null;
    }
  }
  if (!env || typeof env !== 'object' || !('response' in env)) return { error: `응답 형식을 알 수 없음: ${text.slice(0, 300)}` };
  if (env.error || (env.status && !/^(success|ok|completed?|done)$/i.test(String(env.status)))) {
    return { error: `status=${env.status} ${typeof env.error === 'string' ? env.error : JSON.stringify(env.error || '')}`.trim() };
  }
  return {
    text: typeof env.response === 'string' ? env.response : JSON.stringify(env.response),
    conversationId: typeof env.conversation_id === 'string' ? env.conversation_id : null,
  };
}

/**
 * 프롬프트 하나를 실행해 응답 텍스트를 돌려준다. 실패하면 이유를 trail.log에 남기고 null.
 * @param {string} prompt
 * @param {{engine?:string, agent?:string, model?:string, antigravityModel?:string|null}} opts
 */
export async function runLLM(prompt, { engine = 'auto', agent = 'claude', model, antigravityModel = null } = {}) {
  const picked = pickEngine(engine, agent);
  if (!picked.bin) {
    logError('llm', `요약·회고에 쓸 CLI를 찾지 못함(${picked.engine === 'antigravity' ? 'agy' : 'claude'}${ENGINES.includes(engine) ? '' : '·다른 쪽도 없음'})`);
    return null;
  }
  if (picked.engine === 'claude') {
    // 도구 없이, 세션 기록을 남기지 않고 실행한다.
    return run(picked.bin, ['-p', '--model', model, '--no-session-persistence', '--tools', ''], { input: prompt, label: `claude -p --model ${model}` });
  }
  const args = ['-p', prompt, '--output-format', 'json', '--sandbox', '--disable-slash-commands', '--print-timeout', `${Math.floor(TIMEOUT_MS / 1000) - 10}s`];
  if (antigravityModel) args.push('--model', antigravityModel);
  const label = `agy -p${antigravityModel ? ` --model ${antigravityModel}` : ''}`;
  const out = await run(picked.bin, args, { label });
  if (out === null) return null;
  const r = unwrapAgyOutput(out);
  if (r.conversationId) await cleanAgyConversation(picked.bin, r.conversationId);
  if (r.error) {
    logError('agy', `${label} 실패: ${r.error}`);
    return null;
  }
  return r.text;
}
