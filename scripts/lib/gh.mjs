import { execFileSync } from 'node:child_process';

/** @returns {'open'|'draft'|'merged'|'closed'|'unknown'} */
export function prState(pr, cwd) {
  try {
    const out = execFileSync('gh', ['pr', 'view', String(pr), '--json', 'state,isDraft,mergedAt'], {
      cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000,
    }).toString();
    const j = JSON.parse(out);
    if (j.mergedAt || j.state === 'MERGED') return 'merged';
    if (j.state === 'CLOSED') return 'closed';
    if (j.state === 'OPEN') return j.isDraft ? 'draft' : 'open';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}
