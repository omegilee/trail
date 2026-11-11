import fs from 'node:fs';
import { runHook } from './lib/hookio.mjs';
import { openSession, persist, refreshIndex, sweepProject, catchUpPending } from './lib/session.mjs';
import { withLock, loadState } from './lib/state.mjs';
import { globalOptionEnv } from './lib/config.mjs';
import { dataDir } from './lib/paths.mjs';

// 세션 시작·재개: 기록을 만들고, 같은 프로젝트에 시간 규칙을 적용하고, 밀린 요약을 처리한다.
runHook('session-start', async input => {
  const opened = openSession(input);
  if (!opened) return;
  const { config } = opened;
  const projectDir = opened.state.projectDir;
  exportSessionEnv(input.session_id); // 다른 처리가 실패해도 CLI가 세션을 찾을 수 있게 먼저
  await withLock(input.session_id, async () => {
    const s = loadState(input.session_id) || opened.state;
    if (input.transcript_path) s.transcriptPath = input.transcript_path;
    persist(s, config);
  });
  await sweepProject(projectDir, config.timing);
  catchUpPending(projectDir);
  refreshIndex(projectDir);
});

/** 이 세션의 Bash 명령(trail CLI)이 데이터 폴더·현재 세션·전역 설정을 알 수 있게 내보낸다. */
function exportSessionEnv(sessionId) {
  const file = process.env.CLAUDE_ENV_FILE;
  if (!file) return;
  const q = v => `'${String(v).replace(/'/g, `'\\''`)}'`;
  const vars = { TRAIL_DATA_DIR: dataDir(), TRAIL_SESSION_ID: sessionId, ...globalOptionEnv() };
  fs.appendFileSync(file, Object.entries(vars).map(([k, v]) => `export ${k}=${q(v)}\n`).join(''));
}
