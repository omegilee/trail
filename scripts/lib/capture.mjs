import fs from 'node:fs';
import { convertTranscript } from './transcript.mjs';
import { sessionPath } from './store.mjs';

/** transcript(.jsonl)에서 새로 생긴 줄을 transcript.md 끝에 덧붙인다. */
export function captureTranscript(state) {
  if (!state.transcriptPath || !state.folder) return state;
  const { markdown, offset } = convertTranscript(state.transcriptPath, state.transcriptOffset || 0);
  if (markdown) fs.appendFileSync(sessionPath(state, 'transcript.md'), markdown);
  return { ...state, transcriptOffset: offset };
}
