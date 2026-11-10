import fs from 'node:fs';
import { prState } from './gh.mjs';
import { applyPrStates } from './classify.mjs';
import { listStates, loadState, saveState, withLock } from './state.mjs';
import { syncFolder, writeFrontmatter } from './store.mjs';
import { writeIndex } from './index-md.mjs';
import { nowLocal } from './paths.mjs';

/**
 * 프로젝트의 진행중 세션들의 PR 상태를 gh로 다시 조회한다.
 * 같은 브랜치의 PR 결과는 그 브랜치를 가진 다른 진행중 세션(PR 없음)에도 붙인다.
 * @returns {Promise<number>} 상태가 바뀐 세션 수
 */
export async function refreshProject(projectDir) {
  const live = listStates().filter(s => s.projectDir === projectDir && s.status === 'in-progress');
  const lookups = new Map(); // pr → state
  const byBranch = new Map(); // branch → {pr, prUrl}
  for (const s of live) {
    for (const w of s.work) {
      if (!w.pr) continue;
      if (!lookups.has(w.pr)) lookups.set(w.pr, prState(w.pr, fs.existsSync(s.projectRoot) ? s.projectRoot : undefined));
      if (w.branch && lookups.get(w.pr) !== 'unknown') byBranch.set(w.branch, { pr: w.pr, prUrl: w.prUrl });
    }
  }
  let changed = 0;
  const now = nowLocal();
  for (const { sessionId } of live) {
    await withLock(sessionId, async () => {
      let s = loadState(sessionId);
      if (!s) return;
      for (const w of s.work) {
        if (!w.pr && w.branch && byBranch.has(w.branch)) Object.assign(w, byBranch.get(w.branch), { prState: 'open' });
      }
      const before = s.status;
      s = applyPrStates(s, Object.fromEntries(lookups), now);
      s = syncFolder(s);
      writeFrontmatter(s);
      saveState(s);
      if (s.status !== before) changed++;
    });
  }
  writeIndex(projectDir, listStates());
  return changed;
}
