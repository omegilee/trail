import { runHook } from './lib/hookio.mjs';
import { openSession, persist, refreshIndex, reactivate } from './lib/session.mjs';
import { withLock, loadState, saveState } from './lib/state.mjs';
import { matchCommand } from './lib/evidence.mjs';
import { applyEvidence } from './lib/classify.mjs';
import { nowLocal } from './lib/paths.mjs';

runHook('post-tool', async input => {
  if (input.tool_name !== 'Bash') return;
  const evs = matchCommand(input.tool_input?.command, input.tool_response?.stdout);
  const opened = openSession(input, { create: evs.length > 0 });
  if (!opened) return;
  const { config } = opened;
  await withLock(input.session_id, async () => {
    let s = loadState(input.session_id) || opened.state;
    const now = nowLocal();
    s.lastActivity = now;
    const revived = reactivate(s);
    if (!evs.length && !revived) {
      saveState(s);
      return;
    }
    if (evs.length) s = applyEvidence(s, evs, now);
    persist(s, config);
  });
  if (evs.length) refreshIndex(opened.state.projectDir);
});
