import { runHook } from './lib/hookio.mjs';
import { projectFromCwd } from './lib/session.mjs';
import { refreshProject } from './lib/refresh.mjs';

// SessionStart에서 async로 실행: 진행중 세션의 PR 머지 여부를 갱신한다.
// 동기 SessionStart 훅과 동시에 돌기 때문에 이 세션의 상태에 기대지 않고 cwd로 프로젝트를 정한다.
runHook('refresh', async input => {
  const project = projectFromCwd(input.cwd);
  if (project) await refreshProject(project.projectDir);
});
