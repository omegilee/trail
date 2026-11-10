import { runHook } from './lib/hookio.mjs';
import { openSession, persist, markInterrupted, refreshIndex, currentBranch, isDefaultBranch } from './lib/session.mjs';
import { withLock, loadState } from './lib/state.mjs';
import { setBranch } from './lib/classify.mjs';
import fs from 'node:fs';
import { nowLocal, dataDir } from './lib/paths.mjs';

runHook('session-start', async input => {
  const opened = openSession(input);
  if (!opened) return;
  const { config } = opened;
  const projectDir = opened.state.projectDir;
  await withLock(input.session_id, async () => {
    let s = loadState(input.session_id) || opened.state;
    s.session = 'active';
    s.endReason = null;
    // 재개한 세션은 끝날 때 전체 대화로 요약을 다시 만든다.
    if (input.source === 'resume' && s.summary === 'done') s.summary = 'stale';
    s.lastActivity = nowLocal();
    if (input.transcript_path) s.transcriptPath = input.transcript_path;
    const branch = currentBranch(input.cwd || s.projectRoot);
    if (branch && !isDefaultBranch(input.cwd || s.projectRoot, branch)) s = setBranch(s, branch);
    persist(s, config);
  });
  await markInterrupted(projectDir, input.session_id);
  refreshIndex(projectDir);
  exportSessionEnv(input.session_id);
});

/** 이 세션의 Bash 명령(trail CLI)이 데이터 폴더와 현재 세션을 알 수 있게 내보낸다. */
function exportSessionEnv(sessionId) {
  const file = process.env.CLAUDE_ENV_FILE;
  if (!file) return;
  const q = v => `'${String(v).replace(/'/g, `'\\''`)}'`;
  fs.appendFileSync(file, `export TRAIL_DATA_DIR=${q(dataDir())}\nexport TRAIL_SESSION_ID=${q(sessionId)}\n`);
}
