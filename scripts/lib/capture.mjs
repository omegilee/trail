import fs from 'node:fs';
import { convertTranscript } from './transcript.mjs';
import { ensureSessionFolder, transcriptFilePath } from './store.mjs';

/**
 * transcript(.jsonl)에서 새로 생긴 대화를 원문 문서 끝에 덧붙이고, 새로 나온 세션 제목을 상태에 담는다.
 * 세션 폴더는 옮길 대화가 처음 생길 때 만든다(대화 없는 세션·원본을 남기지 않는 내부 세션은 파일을 만들지 않음).
 * 제목이 바뀌면 이어서 호출하는 persist(syncFolder)가 폴더·파일 이름을 바꾼다.
 */
export function captureTranscript(state, config) {
  if (!state.transcriptPath) return state;
  const { markdown, offset, customTitle, aiTitle } = convertTranscript(state.transcriptPath, state.transcriptOffset || 0);
  let s = {
    ...state,
    transcriptOffset: offset,
    ...(customTitle ? { customTitle } : {}),
    ...(aiTitle ? { aiTitle } : {}),
  };
  if (markdown) {
    s = ensureSessionFolder(s, config);
    fs.appendFileSync(transcriptFilePath(s), markdown);
  }
  return s;
}
