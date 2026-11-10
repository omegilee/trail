import fs from 'node:fs';
import { convertTranscript } from './transcript.mjs';
import { transcriptFilePath } from './store.mjs';

/**
 * transcript(.jsonl)에서 새로 생긴 줄을 원문 문서 끝에 덧붙이고, 새로 나온 세션 제목을 상태에 담는다.
 * 제목이 바뀌면 이어서 호출하는 persist(syncFolder)가 폴더·파일 이름을 바꾼다.
 */
export function captureTranscript(state) {
  if (!state.transcriptPath || !state.folder) return state;
  const { markdown, offset, customTitle, aiTitle } = convertTranscript(state.transcriptPath, state.transcriptOffset || 0);
  if (markdown) fs.appendFileSync(transcriptFilePath(state), markdown);
  return {
    ...state,
    transcriptOffset: offset,
    ...(customTitle ? { customTitle } : {}),
    ...(aiTitle ? { aiTitle } : {}),
  };
}
