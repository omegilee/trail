import { withLock, loadState, saveState } from '../../scripts/lib/state.mjs';

const [id, n] = process.argv.slice(2);
await withLock(id, async () => {
  const s = loadState(id);
  await new Promise(r => setTimeout(r, 5));
  s.lockCount = (s.lockCount || 0) + 1;
  saveState(s);
});
