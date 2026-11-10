# Trail 플러그인 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude Code 세션의 대화 원문·요약·상태를 Markdown으로 기록하고, 이슈·브랜치·커밋·PR 증거로 계획·진행중·완료·종료를 자동 분류하는 전역 플러그인을 만든다.

**Architecture:** 훅 스크립트(SessionStart·PostToolUse·Stop·SessionEnd)가 증거를 내부 상태 JSON에 쌓고, 순수 함수 `classify`가 상태를 정하고, `store`가 세션 폴더를 상태 폴더로 옮긴다. 요약은 SessionEnd가 띄운 분리 프로세스가 `claude -p`로 만든다. 명령은 `bin/trail` CLI를 호출한다.

**Tech Stack:** Node.js 18+ (ESM `.mjs`), 테스트는 내장 `node:test` + `node:assert/strict`, 유일한 의존성 `yaml@2` (플러그인은 설치 시 `npm install`이 돌지 않으므로 `node_modules/yaml`을 저장소에 커밋).

**Spec:** `docs/superpowers/specs/2026-11-10-trail-plugin-design.md`

## Global Constraints

- 저장소 루트 = 플러그인 루트 (`/Users/leeseunghan/Desktop/project/trail`).
- Node 18 이상. 외부 의존성은 `yaml@2`만.
- 모든 훅은 어떤 경우에도 exit 0. 오류는 `${CLAUDE_PLUGIN_DATA}/trail.log`에 한 줄 JSON으로 남김.
- 환경변수 `TRAIL_INTERNAL=1`이면 모든 훅과 CLI 진입점이 즉시 종료.
- 상태 값: `planned | in-progress | done | closed`. 폴더 이름도 같음.
- stage 값: `none | issue | branch | committed | pr-open | pr-merged | pr-closed`.
- session 값: `active | ended | interrupted`. interrupted 기준: SessionEnd 없이 마지막 활동 후 30분 초과.
- 기본 저장소 루트 `~/trail`, 기본 요약 모델 `claude-haiku-5-5`, 기본 `summary.mode: auto`.
- 기본 타입 키와 라벨: `rule-violation`=룰 위반, `improvement`=개선 내용, `decision`=결정 사항, `follow-up`=후속 작업.
- 세션 폴더 이름: `{YYYY-MM-DD}_{HHMM}_{session_id 앞 8자리}` + (slug 있으면) `_{slug}`. 시각은 세션 시작 로컬 시간.
- 플러그인 데이터 경로: 환경변수 `CLAUDE_PLUGIN_DATA`, 없으면 `~/.claude/plugins/data/trail` (테스트에서는 임시 폴더로 지정).

## Review Focus

1. 체인 명령(`git switch -c x && git commit -m "..."`), `git -C <path> commit`, heredoc 커밋 메시지 → 한 명령에서 여러 증거가 모두 잡혀야 한다. (Task 3 테스트)
2. 같은 세션의 PostToolUse 훅이 동시에 실행 → 증거가 유실되거나 상태 JSON이 깨지면 안 된다. (Task 2 잠금 테스트)
3. git 저장소가 아닌 폴더(`~` 등)에서 시작한 세션 → 오류 없이 `cwd`를 프로젝트로 기록한다. (Task 1 테스트)
4. `--resume`으로 다시 열린 세션 → 새 폴더를 만들지 않고 기존 폴더에 이어 쓰고 `session: active`로 돌아간다. (Task 8 테스트)
5. transcript에 모르는 줄 형식·깨진 JSON 줄 → 건너뛰고 나머지를 변환한다. (Task 6 테스트)

---

### Task 1: 스캐폴드, 설정, 프로젝트 판별

**Files:**
- Create: `package.json`, `.claude-plugin/plugin.json`, `.gitignore`, `scripts/lib/config.mjs`, `scripts/lib/project.mjs`, `scripts/lib/paths.mjs`
- Test: `tests/config.test.mjs`, `tests/project.test.mjs`

**Interfaces:**
- Produces:
  - `loadConfig(projectRoot: string) -> Config`
    `Config = { enabled: boolean, storage: string(절대경로), project: string|null, summary: {mode:'auto'|'manual', model:string}, types: Record<string,{label:string, fields?:string[]}>, rules: {id_pattern?:string, index?:string} }`
  - `findProjectRoot(cwd: string) -> string` (git 루트, 아니면 cwd)
  - `resolveProjectDir(storage: string, name: string, projectRoot: string) -> string` (충돌 시 `<name>-<sha1(projectRoot) 앞 4자리>`, 폴더에 `.trail-project` 기록)
  - `dataDir() -> string`, `expandHome(p: string) -> string`

- [ ] **Step 1:** `git init`, `npm init -y` 후 `package.json`에 `"type":"module"`, `"engines":{"node":">=18"}`, `"scripts":{"test":"node --test tests/"}` 설정. `npm install yaml@2` 후 `node_modules/yaml`을 커밋 대상에 포함(`.gitignore`에 `node_modules/*`와 `!node_modules/yaml/`).
- [ ] **Step 2:** `.claude-plugin/plugin.json` = `{"name":"trail","version":"0.1.0","description":"세션 대화·상태를 Markdown으로 기록·분류"}`.
- [ ] **Step 3: 실패하는 테스트 작성**

```js
test('설정 파일이 없으면 기본값', () => {
  const c = loadConfig(tmpDirWithout('.claude/trail.yaml'));
  assert.equal(c.enabled, true);
  assert.equal(c.storage, path.join(os.homedir(), 'trail'));
  assert.deepEqual(c.summary, { mode: 'auto', model: 'claude-haiku-5-5' });
  assert.deepEqual(Object.keys(c.types), ['rule-violation','improvement','decision','follow-up']);
});
test('프로젝트 설정이 기본 타입에 병합되고 ~가 확장됨', () => {
  // trail.yaml: storage: ~/x, types: { perf: { label: 성능 } }, summary: { mode: manual }
  assert.equal(c.storage, path.join(os.homedir(), 'x'));
  assert.equal(c.types.perf.label, '성능');
  assert.equal(c.types.decision.label, '결정 사항');
  assert.equal(c.summary.model, 'claude-haiku-5-5');
});
test('깨진 YAML이면 기본값 + enabled 유지', ...);
test('git 루트가 아니면 cwd를 반환', () => assert.equal(findProjectRoot(nonGitTmp), nonGitTmp));
test('git 하위 폴더에서 루트를 찾음', ...);
test('같은 이름 다른 경로면 해시 접미사', () => {
  const a = resolveProjectDir(store, 'app', '/p/one');
  const b = resolveProjectDir(store, 'app', '/p/two');
  assert.equal(path.basename(a), 'app');
  assert.match(path.basename(b), /^app-[0-9a-f]{4}$/);
  assert.equal(resolveProjectDir(store, 'app', '/p/one'), a);
});
```

- [ ] **Step 4:** `npm test` → FAIL (모듈 없음).
- [ ] **Step 5:** 구현. git 루트는 `git rev-parse --show-toplevel`을 `execFileSync`(timeout 2000ms, 실패 시 cwd). 프로젝트 이름 기본값은 `path.basename(projectRoot)`.
- [ ] **Step 6:** `npm test` → PASS.
- [ ] **Step 7:** 커밋 `feat: scaffold plugin, config and project resolution`.

---

### Task 2: frontmatter와 내부 상태(잠금 포함)

**Files:**
- Create: `scripts/lib/frontmatter.mjs`, `scripts/lib/state.mjs`
- Test: `tests/frontmatter.test.mjs`, `tests/state.test.mjs`

**Interfaces:**
- Produces:
  - `parseDoc(text: string) -> {data: object, body: string}`, `stringifyDoc(data: object, body: string) -> string`
  - `State = { sessionId, projectRoot, projectDir, folder(projectDir 기준 상대경로), startedAt(ISO), lastActivity(ISO), session, status, stage, statusSource:'auto'|'manual', statusReason:string|null, statusSetAt, work: {branch?:string, issue?:number, pr?:number, prUrl?:string, prState?:string}[], evidence: {id:string, at:string, value:string}[], newEvidenceAfterManual: boolean, transcriptPath, transcriptOffset:number, endReason:string|null, uncommitted:number, summary: 'pending'|'done'|'failed'|null }`
  - `loadState(sessionId) -> State|null`, `saveState(state) -> void`, `listStates() -> State[]`
  - `withLock(sessionId, fn: () => T) -> T` (`<id>.lock` 파일을 `fs.openSync(...,'wx')`로 획득, 50ms 간격 최대 40회 재시도, 10초 넘은 잠금은 제거)

- [ ] **Step 1: 실패하는 테스트**

```js
test('frontmatter 왕복', () => {
  const t = stringifyDoc({ status: 'done', work: [{ pr: 3 }] }, '# 제목\n');
  assert.deepEqual(parseDoc(t), { data: { status: 'done', work: [{ pr: 3 }] }, body: '# 제목\n' });
});
test('frontmatter 없는 문서', () => assert.deepEqual(parseDoc('본문'), { data: {}, body: '본문' }));
test('상태 저장·로드', ...);
test('동시 withLock 20회에서 증거 20개 모두 보존', async () => {
  // child_process.fork로 20개 프로세스가 각각 withLock 안에서 load→evidence.push→save
  assert.equal(loadState('s1').evidence.length, 20);
});
```

- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** 구현. 저장 경로 `dataDir()/sessions/<sessionId>.json`, 쓰기는 임시 파일 후 `rename`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** 커밋 `feat: state store with file lock and frontmatter helpers`.

---

### Task 3: 증거 감지

**Files:**
- Create: `scripts/lib/evidence.mjs`
- Test: `tests/evidence.test.mjs`

**Interfaces:**
- Produces: `matchCommand(command: string, stdout: string) -> Evidence[]`
  `Evidence = { id: 'E1'|'E2'|'E3'|'E5'|'E6'|'E7', value: string, branch?: string, issue?: number, pr?: number, prUrl?: string }`
  `issueFromBranch(branch: string) -> number|null`

패턴 (명령 전체에서 전역 검색, 한 명령에서 여러 개 가능):

| id | 명령 패턴 | 값 |
|---|---|---|
| E1 | `gh issue create` + stdout `github.com/<o>/<r>/issues/(\d+)` | URL, issue |
| E2 | `gh issue (view\|develop) #?(\d+)` / 커밋 메시지 안 `#(\d+)` | issue |
| E3 | `git [-C p] switch (-c\|-C\|--create) (\S+)`, `git [-C p] checkout -[bB] (\S+)`, `git worktree add .* -b (\S+)` | branch |
| E5 | `git [-C p] commit` + stdout `^\[(\S+) ([0-9a-f]{7,40})\]` | sha, branch |
| E6 | `git [-C p] push` | 명령 문자열 |
| E7 | `gh pr create` + stdout `github.com/<o>/<r>/pull/(\d+)` | URL, pr |

`issueFromBranch`: `/(?:^|\/)(\d+)[-_]/` (예: `fix/12-login` → 12).

- [ ] **Step 1: 실패하는 테스트**

```js
test('체인 명령에서 E3와 E5 모두', () => {
  const ev = matchCommand('git switch -c fix/12-login && git commit -m "fix #12"', '[fix/12-login 1a2b3c4] fix #12');
  assert.deepEqual(ev.map(e => e.id).sort(), ['E2','E3','E5']);
  assert.equal(ev.find(e => e.id === 'E3').branch, 'fix/12-login');
  assert.equal(ev.find(e => e.id === 'E2').issue, 12);
});
test('git -C 경로 commit', ...);
test('heredoc 커밋 메시지', () => matchCommand('git commit -F - <<EOF\nmsg\nEOF', '[main abc1234] msg') /* E5 */);
test('gh pr create URL', () => {
  const [e] = matchCommand('gh pr create --fill', 'https://github.com/o/r/pull/34\n');
  assert.deepEqual([e.id, e.pr], ['E7', 34]);
});
test('URL 없는 gh pr create 출력은 증거 아님', () => assert.deepEqual(matchCommand('gh pr create', 'error'), []));
test('관련 없는 명령', () => assert.deepEqual(matchCommand('npm test', 'ok'), []));
test('issueFromBranch', () => { assert.equal(issueFromBranch('fix/12-login'), 12); assert.equal(issueFromBranch('main'), null); });
```

- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** 커밋 `feat: evidence matcher for git and gh commands`.

---

### Task 4: 상태 판정과 수동 지정

**Files:**
- Create: `scripts/lib/classify.mjs`
- Test: `tests/classify.test.mjs`

**Interfaces:**
- Consumes: `State`, `Evidence` (Task 2, 3), `issueFromBranch`
- Produces:
  - `classify(state: State) -> {stage: string, status: string}` (순수 함수, 스펙 5-2 표)
  - `applyEvidence(state: State, evs: Evidence[], now: string) -> State` (evidence 추가, `work` 병합, auto면 재판정, manual이면 `newEvidenceAfterManual=true`)
  - `applyPrStates(state: State, prs: Record<number, 'open'|'draft'|'merged'|'closed'|'unknown'>, now) -> State`
  - `setManual(state: State, status: string|'auto', reason: string|null, now) -> State`

판정 규칙:
- stage 순위 `none<issue<branch<committed<pr-open<pr-merged`. auto는 현재 stage보다 낮은 결과로 바꾸지 않음.
- `work`의 PR이 하나 이상 있고 모두 `merged` → `pr-merged`/done. 모두 `closed`(머지 없음) → `pr-closed`/closed (하락 허용 유일 예외). 하나라도 open/draft → `pr-open`. `unknown`은 이전 값 유지.
- E4(SessionStart 현재 브랜치)는 `work.branch`만 채우고 stage를 올리지 않음.
- `setManual(..., 'auto')`는 `statusSource='auto'`, `newEvidenceAfterManual=false` 후 `classify`.

- [ ] **Step 1: 실패하는 테스트** (각 행을 하나의 테스트로)

```js
const cases = [
  [[], 'none', 'closed'],
  [[{id:'E1', issue:3}], 'issue', 'planned'],
  [[{id:'E3', branch:'b'}], 'branch', 'in-progress'],
  [[{id:'E5', branch:'b'}], 'committed', 'in-progress'],
  [[{id:'E7', pr:5}], 'pr-open', 'in-progress'],
];
test('PR 둘 중 하나만 merged면 pr-open', ...);
test('모두 merged면 done', ...);
test('모두 closed면 closed로 하락', ...);
test('auto는 stage를 내리지 않음', ...);
test('manual 이후 새 증거는 상태를 바꾸지 않고 플래그만', () => {
  let s = setManual(base(), 'closed', '접음', T0);
  s = applyEvidence(s, [{ id: 'E7', pr: 9 }], T1);
  assert.equal(s.status, 'closed'); assert.equal(s.newEvidenceAfterManual, true);
});
test('auto로 해제하면 증거로 재판정', ...);
test('manual은 뒤로도 이동 가능 (done → in-progress)', ...);
test('브랜치 이름에서 issue를 work에 채움', ...);
```

- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** 커밋 `feat: evidence-based classification with manual override`.

---

### Task 5: 세션 폴더 저장소와 INDEX.md

**Files:**
- Create: `scripts/lib/store.mjs`, `scripts/lib/index-md.mjs`
- Test: `tests/store.test.mjs`, `tests/index-md.test.mjs`

**Interfaces:**
- Consumes: `State`, `parseDoc/stringifyDoc`, `Config.types`
- Produces:
  - `folderName(startedAt: string, sessionId: string, slug?: string) -> string`
  - `ensureSessionFolder(state: State, config: Config) -> State` (`<status>/<folderName>/`와 빈 `summary.md`·`transcript.md` 생성. summary 본문은 `# (요약 전)` + 타입 라벨별 빈 `## ` 섹션)
  - `syncFolder(state: State) -> State` (status 폴더가 다르면 rename, slug 있으면 이름 변경, `state.folder` 갱신)
  - `writeFrontmatter(state: State) -> void` (summary.md의 frontmatter만 스펙 4장 필드로 교체, 본문 유지)
  - `writeIndex(projectDir: string, states: State[]) -> void`
  - `stateToFrontmatter(state: State) -> object`

INDEX.md 형식:

```markdown
# Trail — <project>

> 시간: 로컬 시간 기준. 진행중·계획 세션만 표시.

## <work.branch 또는 "(브랜치 없음)">
| 상태 | stage | PR | 마지막 활동 | 세션 | 비고 |
|---|---|---|---|---|---|
| 진행중 | pr-open | #34 | 2026-11-10 15:40 | [2026-11-10_1430_a1b2c3d4](in-progress/2026-11-10_1430_a1b2c3d4/summary.md) | (수동) 사유 |
```

상태 한글 라벨: planned=계획, in-progress=진행중, done=완료, closed=종료. 비고 항목: `(수동) <사유>`, `수동 지정 이후 새 증거 있음`, `확인 불가`(prState unknown), `커밋하지 않은 변경 N개`.

- [ ] **Step 1: 실패하는 테스트**

```js
test('folderName', () => assert.equal(folderName('2026-11-10T14:30:00', 'a1b2c3d4-9999', 'fix-login'), '2026-11-10_1430_a1b2c3d4_fix-login'));
test('상태 변경 시 폴더 이동, 파일 유지', ...);
test('frontmatter 갱신이 본문을 보존', ...);
test('INDEX는 planned·in-progress만, 같은 브랜치끼리 묶음', ...);
test('INDEX 비고: 수동·새 증거·확인 불가·미커밋', ...);
```

- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** 커밋 `feat: session folder store and INDEX.md`.

---

### Task 6: transcript 변환

**Files:**
- Create: `scripts/lib/transcript.mjs`
- Test: `tests/transcript.test.mjs`, `tests/fixtures/transcript.jsonl`

**Interfaces:**
- Produces: `convertTranscript(jsonlPath: string, fromOffset: number) -> {markdown: string, offset: number}` (offset = 처리한 바이트 위치. 마지막 줄이 개행으로 끝나지 않으면 그 줄은 다음 호출로 미룸)

변환 규칙:
- `type: "user"`이고 `message.content`가 문자열 또는 `text` 블록 → `### 사용자 · HH:MM` + 본문. `tool_result` 블록만 있는 user 줄은 건너뜀.
- `type: "assistant"`의 `text` 블록 → `### Claude · HH:MM` + 본문. `tool_use` 블록 → `- 🔧 <name>: <요약>` (Bash는 `input.command` 첫 줄, Read/Edit/Write는 `input.file_path`, 그 외 이름만). 요약은 120자 자름.
- `isSidechain: true`, 그 밖의 type, JSON 파싱 실패 줄은 건너뜀.

- [ ] **Step 1:** 픽스처 작성: user 문자열, assistant text+tool_use(Bash), user tool_result, 모르는 type, 깨진 JSON 줄, 개행 없는 마지막 줄.
- [ ] **Step 2: 실패하는 테스트**

```js
test('사용자·Claude·도구 줄 변환, 결과 본문 제외', ...);
test('모르는 type과 깨진 줄은 건너뜀', ...);
test('offset 이후만 변환하고 미완성 마지막 줄은 남김', () => {
  const a = convertTranscript(f, 0); const b = convertTranscript(f, a.offset);
  assert.equal(b.markdown, ''); // 파일 변화 없음
});
```

- [ ] **Step 3:** `npm test` → FAIL.
- [ ] **Step 4:** 구현 (`fs.openSync` + `readSync`로 offset부터 읽음).
- [ ] **Step 5:** `npm test` → PASS.
- [ ] **Step 6:** 커밋 `feat: incremental transcript to markdown converter`.

---

### Task 7: GitHub PR 상태 조회와 갱신

**Files:**
- Create: `scripts/lib/gh.mjs`, `scripts/lib/refresh.mjs`
- Test: `tests/refresh.test.mjs`, `tests/fixtures/bin/gh` (가짜 gh: 환경변수 `FAKE_GH_STATE`의 JSON을 출력, `FAKE_GH_FAIL=1`이면 exit 1)

**Interfaces:**
- Consumes: `applyPrStates`, `syncFolder`, `writeFrontmatter`, `writeIndex`, `listStates`, `withLock`
- Produces:
  - `prState(pr: number, cwd: string) -> 'open'|'draft'|'merged'|'closed'|'unknown'` (`gh pr view <n> --json state,isDraft,mergedAt`, timeout 5000ms, 실패·gh 없음은 unknown)
  - `refreshProject(projectDir: string) -> number` (해당 projectDir의 in-progress 상태들의 work PR을 조회해 갱신, 같은 branch를 가진 세션들에 같은 결과 적용, INDEX 재생성, 바뀐 세션 수 반환)

- [ ] **Step 1: 실패하는 테스트** (PATH 앞에 `tests/fixtures/bin`)

```js
test('merged면 done 폴더로 이동', ...);
test('gh 실패면 unknown, 폴더 유지, INDEX에 확인 불가', ...);
test('같은 브랜치의 이전 세션도 함께 done', ...);
```

- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** 커밋 `feat: PR state refresh via gh`.

---

### Task 8: 훅 스크립트와 hooks.json

**Files:**
- Create: `scripts/lib/hookio.mjs`, `scripts/lib/session.mjs`, `scripts/hook-session-start.mjs`, `scripts/hook-post-tool.mjs`, `scripts/hook-refresh.mjs`, `scripts/hook-stop.mjs`, `scripts/hook-session-end.mjs`, `hooks/hooks.json`
- Test: `tests/hooks.test.mjs`, `tests/fixtures/hook-inputs/*.json`

**Interfaces:**
- Consumes: Task 1~7 전부
- Produces:
  - `runHook(handler: (input: object) => void|Promise<void>) -> void` (`TRAIL_INTERNAL` 검사, stdin JSON 파싱, 예외는 로그, 항상 exit 0)
  - `openSession(input) -> {state: State, config: Config}|null` (`enabled:false`면 null. 상태가 없으면 생성)
  - `markInterrupted(projectDir, currentSessionId, now) -> number`

훅별 동작 (스펙 6장):
- SessionStart: `openSession`; `source==='resume'`이면 기존 상태에서 `session='active'`, `endReason=null`; 현재 브랜치(`git rev-parse --abbrev-ref HEAD`)가 기본 브랜치(`git symbolic-ref refs/remotes/origin/HEAD`의 끝, 없으면 main/master)가 아니면 E4로 `work.branch` 채움; `markInterrupted`; `ensureSessionFolder`, `writeFrontmatter`, `writeIndex`.
- hook-refresh (SessionStart, async): `refreshProject`.
- PostToolUse: `tool_name !== 'Bash'`면 종료. `matchCommand(tool_input.command, tool_response.stdout)`가 비면 `lastActivity`만 갱신하고 종료. 아니면 `withLock` 안에서 `applyEvidence` → `syncFolder` → `writeFrontmatter` → `writeIndex`.
- Stop: `convertTranscript` 결과를 transcript.md에 append, offset·lastActivity 갱신.
- SessionEnd: transcript 마지막 변환, `git status --porcelain` 줄 수 → `uncommitted`, `session='ended'`, `endReason=input.reason`, frontmatter·INDEX 갱신. `summary.mode==='auto'`면 `spawn(process.execPath, [summarize.mjs, sessionId], {detached:true, stdio:'ignore', env:{...process.env, TRAIL_INTERNAL:'1'}}).unref()` 후 `summary='pending'`.

`hooks/hooks.json`:

```json
{
  "description": "Trail session recorder",
  "hooks": {
    "SessionStart": [{ "hooks": [
      { "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/hook-session-start.mjs\"", "timeout": 10 },
      { "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/hook-refresh.mjs\"", "async": true }
    ]}],
    "PostToolUse": [{ "matcher": "Bash", "hooks": [
      { "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/hook-post-tool.mjs\"", "timeout": 10 }
    ]}],
    "Stop": [{ "hooks": [
      { "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/hook-stop.mjs\"", "timeout": 10 }
    ]}],
    "SessionEnd": [{ "hooks": [
      { "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/hook-session-end.mjs\"", "timeout": 5 }
    ]}]
  }
}
```

- [ ] **Step 1:** 훅 입력 픽스처 작성(start-startup, start-resume, post-bash-branch, post-bash-pr, stop, end). `transcript_path`는 Task 6 픽스처, `cwd`는 테스트가 만든 임시 git 저장소.
- [ ] **Step 2: 실패하는 테스트** (스크립트를 `spawnSync`로 실행, `CLAUDE_PLUGIN_DATA`·HOME을 임시 폴더로)

```js
test('startup → closed 폴더에 summary·transcript 생성', ...);
test('브랜치 생성 → in-progress로 이동', ...);
test('PR 생성 → stage pr-open, INDEX에 #34', ...);
test('stop → transcript.md에 내용 추가, 두 번 실행해도 중복 없음', ...);
test('end → session ended, reason 기록, summary pending (summary.mode manual이면 null)', ...);
test('resume → 같은 폴더, session active', ...);
test('30분 넘게 끝나지 않은 다른 세션은 interrupted', ...);
test('TRAIL_INTERNAL=1이면 아무 파일도 만들지 않음', ...);
test('enabled:false 프로젝트는 아무 파일도 만들지 않음', ...);
test('깨진 stdin이어도 exit 0', ...);
test('git 저장소가 아닌 cwd에서도 동작', ...);
```

- [ ] **Step 3:** `npm test` → FAIL.
- [ ] **Step 4:** 구현.
- [ ] **Step 5:** `npm test` → PASS.
- [ ] **Step 6:** 커밋 `feat: hook scripts and hooks.json`.

---

### Task 9: 섹션 항목과 룰 ID 검증

**Files:**
- Create: `scripts/lib/entries.mjs`
- Test: `tests/entries.test.mjs`

**Interfaces:**
- Consumes: `Config`, `parseDoc/stringifyDoc`
- Produces:
  - `formatEntry(typeKey: string, typeDef, entry: object, source: 'hook'|'llm'|'manual') -> string`
    기본 필드 순서: rule-violation `[severity, ruleId, file, content, action]` → `- [high] S-x · a.ts — 내용 → 조치 (source: llm)`; improvement `[target, change, reason]`; decision `[decision, alternatives, reason]`; follow-up `[task, priority, issue]`. 그 외 타입은 `typeDef.fields` 순서로 `·` 구분. 빈 필드는 생략.
  - `validateRuleId(ruleId: string|undefined, rules: Config['rules'], projectRoot: string) -> null|'invalid'|'unregistered'` (index는 YAML에서 문자열 키나 `id` 필드를 모두 수집)
  - `appendEntry(summaryPath: string, label: string, line: string) -> void` (`## <label>` 섹션 끝에 추가, 섹션 없으면 문서 끝에 생성)

- [ ] **Step 1: 실패하는 테스트**

```js
test('룰 위반 한 줄 형식', () => assert.equal(
  formatEntry('rule-violation', {}, { severity:'high', ruleId:'S-temporal', file:'a.ts', content:'트레이스 누락', action:'수정' }, 'llm'),
  '- [high] S-temporal · a.ts — 트레이스 누락 → 수정 (source: llm)'));
test('사용자 정의 타입 fields 순서', ...);
test('id_pattern 불일치 → invalid', ...);
test('index에 없음 → unregistered', ...);
test('설정 없으면 null', ...);
test('섹션 끝에 추가, 다른 섹션 보존', ...);
```

- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** 구현. 검증 결과가 있으면 줄 끝에 ` [invalid]`/` [unregistered]` 부착은 호출 측(`note`, `summarize`)이 한다.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** 커밋 `feat: typed section entries and rule id validation`.

---

### Task 10: 요약 생성

**Files:**
- Create: `scripts/summarize.mjs`, `scripts/lib/summary.mjs`
- Test: `tests/summary.test.mjs`, `tests/fixtures/bin/claude` (가짜 claude: `FAKE_CLAUDE_OUT` 출력)

**Interfaces:**
- Consumes: `loadState/saveState/withLock`, `formatEntry`, `validateRuleId`, `appendEntry`, `syncFolder`, `writeFrontmatter`, `writeIndex`, `loadConfig`
- Produces:
  - `buildPrompt(transcriptMd: string, state: State, types: Config['types']) -> string`
  - `parseSummaryOutput(text: string) -> {title, slug, summary, entries: Record<string, object[]>}|null` (첫 `{`부터 마지막 `}`까지 JSON 파싱, slug는 `^[a-z0-9]+(-[a-z0-9]+){0,4}$`가 아니면 버림)
  - `summarizeSession(sessionId: string) -> boolean`

동작: `claude -p --model <config.summary.model>`에 프롬프트를 stdin으로 전달(timeout 180000ms, env `TRAIL_INTERNAL=1`). 프롬프트는 JSON만 출력하라고 지시하고, 타입 키·라벨·필드 목록과 증거 목록을 넣는다. transcript.md가 60000자를 넘으면 앞 10000자 + 뒤 50000자만 넣는다. 성공 시 본문을 `# <title>` + `## 요약` + 타입 섹션으로 다시 쓰고, LLM 항목은 `source: llm`, 기존 `source: manual` 줄은 보존한다. slug로 폴더 이름 변경, `summary='done'`. 실패 시 `summary='failed'`. 상태(status)는 바꾸지 않는다.

- [ ] **Step 1: 실패하는 테스트**

```js
test('정상 출력 → 제목·섹션·slug 폴더명', ...);
test('manual 항목 보존', ...);
test('룰 ID 미등록 → [unregistered] 부착', ...);
test('JSON 아닌 출력 → summary failed, 본문 유지', ...);
test('잘못된 slug는 무시', ...);
test('긴 transcript는 앞뒤만', () => assert.ok(buildPrompt('x'.repeat(100000), s, t).length < 70000));
```

- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** 커밋 `feat: background session summarizer`.

---

### Task 11: CLI, 명령, 설정 템플릿, 가이드

**Files:**
- Create: `bin/trail` (실행 권한, `#!/usr/bin/env node`), `scripts/cli.mjs`, `commands/status.md`, `commands/note.md`, `commands/summarize.md`, `commands/refresh.md`, `commands/init.md`, `templates/trail.yaml`, `GUIDE.md`, `README.md`
- Test: `tests/cli.test.mjs`

**Interfaces:**
- Consumes: Task 1~10
- Produces: `main(argv: string[], cwd: string) -> {code: number, out: string}`
  - `trail status <planned|in-progress|done|closed|auto> [사유...] [--session <id|폴더>]`
  - `trail note <type> <내용...>` (자유 서술은 `content` 필드에 넣고 `source: manual`. rule-violation이면 `--rule <id> --severity <s> --file <f>` 선택 인자)
  - `trail summarize [--session <id>]`, `trail refresh`, `trail init`
  - 현재 세션: `cwd`의 projectDir에서 `session==='active'`이고 `lastActivity`가 가장 최근인 상태. 없으면 `code 1`, "활성 세션을 찾지 못했습니다. --session으로 지정하세요."
  - `init`: `.claude/trail.yaml`이 있으면 덮어쓰지 않고 code 1.

각 `commands/*.md`는 frontmatter `description`과 `argument-hint`를 두고, 본문은 "다음 명령을 실행하고 결과를 그대로 보고하라: `trail <sub> $ARGUMENTS`" 한 문단.

`GUIDE.md`: 스펙 9장 항목(설정 항목 설명, 타입 추가, 룰 ID 권장 형식 `P-`/`C-`/`S-` + kebab-case, 검증 3단계). `templates/trail.yaml`: 스펙 3장 예시를 전부 주석 처리한 형태.

- [ ] **Step 1: 실패하는 테스트**

```js
test('status done → done 폴더, (수동) 표시', ...);
test('status auto → 증거로 재판정', ...);
test('note decision → 결정 사항 섹션에 source: manual', ...);
test('활성 세션 없음 → code 1 안내문', ...);
test('init 두 번째는 덮어쓰지 않음', ...);
test('알 수 없는 상태 값 → code 1 사용법', ...);
```

- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** 커밋 `feat: trail CLI, slash commands, template and guide`.

---

### Task 12: 실제 세션 검증

**Files:** 없음 (검증만). 문제 발견 시 해당 Task의 파일 수정 + 테스트 추가.

- [ ] **Step 1:** `claude --plugin-dir /Users/leeseunghan/Desktop/project/trail`로 임시 GitHub 저장소에서 세션 시작 → `~/trail/<repo>/closed/<폴더>/` 생성 확인.
- [ ] **Step 2:** 세션 안에서 `git switch -c test/1-trail` → 폴더가 `in-progress/`로 이동, INDEX.md에 브랜치 묶음 확인.
- [ ] **Step 3:** 커밋 → `gh pr create` → stage `pr-open`, PR 번호 확인.
- [ ] **Step 4:** 세션 종료 → transcript.md 내용, `session: ended`, 1~2분 뒤 summary.md 제목·섹션·slug 폴더명 확인.
- [ ] **Step 5:** 웹에서 PR 머지 → 새 세션 시작 또는 `/trail:refresh` → `done/` 이동 확인.
- [ ] **Step 6:** `/trail:status closed 테스트` → `(수동)` 표시, `/trail:status auto`로 해제 확인.
- [ ] **Step 7:** `ps`로 남은 `claude -p` 프로세스가 없는지, 요약 세션이 Trail 기록을 만들지 않았는지 확인.

---

## 향후 (1차 범위 밖)

- 플러그인 내장 스킬: 작업 중 `/trail:note` 사용과 세션 시작 시 INDEX.md 확인을 지시
- GitLab(`glab`) MR, Jira 이슈 감지 (`evidence.mjs`에 패턴 추가, `gh.mjs`와 같은 인터페이스의 `glab.mjs`)
- 세부 타입별 여러 세션 모아 보기
