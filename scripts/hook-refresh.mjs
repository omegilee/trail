import { runHook } from './lib/hookio.mjs';
import { openSession } from './lib/session.mjs';
import { refreshProject } from './lib/refresh.mjs';

// SessionStart에서 async로 실행: 진행중 세션의 PR 머지 여부를 갱신한다.
runHook('refresh', async input => {
  const opened = openSession(input, { create: false });
  if (opened) await refreshProject(opened.state.projectDir);
});
