# Trail 플러그인 설계

- 작성일: 2026-11-10
- 상태: 초안 (사용자 검토 대기)

## 1. 목적

Claude Code 세션의 대화 내용과 상태를 Markdown으로 기록·분류하는 전역 플러그인.

- 세션 대화 원문을 Markdown으로 남기고, 요약을 만든다.
- 세션을 증거(이슈·브랜치·커밋·PR)로 **계획·진행중·완료·종료** 중 하나로 분류한다. 사람이 명시적으로 지정할 수도 있다.
- 요약 안에 **섹션 타입**(룰 위반, 개선 내용, 결정 사항, 후속 작업)별 항목을 남긴다.

배경: 참고 글의 Baden은 에이전트 행동과 룰 위반을 기록하는 관측 도구였다. Trail은 세션 상태 기록을 기본 골격으로 삼고, 룰 위반은 섹션 타입 하나로 흡수한다.

### 성공 기준

1. 플러그인을 설치하면 설정 없이도 모든 세션이 `~/trail/<project>/`에 기록된다.
2. 세션 폴더가 증거에 따라 상태 폴더로 자동 이동하고, 판정 근거가 `summary.md`에 남는다.
3. 다음 세션 에이전트가 `INDEX.md`만 읽고 진행중 작업을 찾을 수 있다.
4. 훅 실패가 Claude Code 세션을 막거나 느리게 하지 않는다.

### 범위 밖 (1차)

- GitLab MR, Jira 이슈 연동 (감지부를 분리해 나중에 추가)
- 대시보드·시각화
- 룰 판정 자체(Rule Guard 역할). Trail은 기록만 한다.

## 2. 전체 구조

플러그인은 전역(user scope)으로 설치하므로 **훅은 모든 프로젝트의 모든 세션에서 실행된다.** 따라서 훅은 가볍고, 실패해도 조용히 넘어가야 한다.

| 계층 | 위치 | 내용 |
|---|---|---|
| 플러그인 (전역) | 플러그인 루트 | 훅, 명령, 기본 타입 스키마, `GUIDE.md` |
| 프로젝트 설정 (선택) | `<project>/.claude/trail.yaml` | 저장 경로, 타입 추가·변경, 룰 ID 규칙, 요약 방식, 끄기 |
| 기록 저장소 | 설정 경로 또는 `~/trail/<project>/` | 세션 폴더, `INDEX.md` |
| 내부 상태 | `${CLAUDE_PLUGIN_DATA}/sessions/<session_id>.json` | 세션별 증거 누적, 마지막 활동 시각, 변환 오프셋 |

### 플러그인 디렉터리

```
trail/                        # 플러그인 루트
├── .claude-plugin/plugin.json
├── hooks/hooks.json
├── scripts/                  # 훅·명령이 호출하는 Node.js 스크립트
│   ├── hook-session-start.mjs
│   ├── hook-post-tool.mjs    # PostToolUse (Bash)
│   ├── hook-refresh.mjs      # SessionStart async: PR 상태 갱신
│   ├── hook-stop.mjs
│   ├── hook-session-end.mjs
│   ├── summarize.mjs         # claude -p 호출
│   └── lib/                  # config, store, evidence, classify, transcript, index
├── bin/trail                 # 명령용 CLI (Bash PATH에 추가됨)
├── commands/
│   ├── status.md             # /trail:status
│   ├── note.md               # /trail:note
│   ├── summarize.md          # /trail:summarize
│   ├── refresh.md            # /trail:refresh
│   └── init.md               # /trail:init
├── templates/trail.yaml      # /trail:init이 복사하는 주석 달린 설정 템플릿
└── GUIDE.md
```

구현 언어: Node.js(18 이상). Node가 없으면 훅은 아무것도 하지 않고 종료한다(exit 0).

## 3. 설정 (`.claude/trail.yaml`)

설정 파일이 없으면 모든 값이 기본값이다.

```yaml
enabled: true                 # false면 이 프로젝트에서 Trail 비활성
storage: ~/trail              # 기록 저장소 루트. 기본 ~/trail
project: my-app               # 저장소 안 프로젝트 폴더 이름. 기본: git 루트 폴더 이름
summary:
  mode: auto                  # auto | manual
  model: claude-haiku-5-5
types:                        # 기본 4개에 추가·변경
  rule-violation: { label: 룰 위반 }
  improvement:    { label: 개선 내용 }
  decision:       { label: 결정 사항 }
  follow-up:      { label: 후속 작업 }
  # perf-issue: { label: 성능 이슈, fields: [target, metric, before, after] }
rules:
  id_pattern: '^[PCS]-[a-z0-9-]+$'   # 선택. 형식 검증
  index: rules/INDEX.yaml            # 선택. 등록 여부 검증
```

- 프로젝트 판별: `cwd`에서 git 루트를 찾는다. git이 아니면 `cwd` 자체를 프로젝트로 본다.
- 프로젝트 폴더 이름 충돌: 프로젝트 폴더에 `.trail-project`(원본 경로 기록)를 두고, 다른 경로가 같은 이름을 쓰면 `<이름>-<경로 해시 4자리>`를 쓴다.

## 4. 저장 구조

```
<storage>/<project>/
├── INDEX.md
├── planned/          # 계획
├── in-progress/      # 진행중
├── done/             # 완료
└── closed/           # 종료
    └── 2026-11-10_1430_로그인 수정_a1b2c3d4/
        ├── summary_a1b2c3d4.md       # 이 문서에서 "summary.md"라고 부르는 요약 문서
        └── conversation_a1b2c3d4.md  # 이 문서에서 "transcript.md"라고 부르는 원문 문서
```

- 세션 폴더 이름: `{YYYY-MM-DD}_{HHmm}_{세션 제목}_{session_id 앞 8자리}`. 일시는 세션 시작 로컬 시간이라 이름순 정렬이 곧 날짜순이다(2026-11-11 변경, 이전: `{세션 제목}_{ID}`, 그 전: 날짜_시각_ID_slug). 세션 제목 우선순위는 앱 제목(transcript의 custom-title) > 자동 제목(ai-title) > 요약 제목 > `제목 없음`이고, 바뀌면 폴더 이름을 따라 바꾼다. 안의 문서는 `summary_<ID 8자리>.md`·`conversation_<ID 8자리>.md`.
- 상태가 바뀌면 세션 폴더를 해당 상태 폴더로 옮긴다(rename 한 번).

### `summary.md`

```markdown
---
세션ID: a1b2c3d4-...
프로젝트: my-app
시작: 2026-11-10T14:30:00
종료: 2026-11-10T15:40:00
세션: 종료됨              # 진행중 | 종료됨 | 중단됨
종료사유: prompt_input_exit
상태: 진행중              # 계획 | 진행중 | 완료 | 종료
단계: PR 열림             # 없음 | 이슈 | 브랜치 | 커밋 | PR 열림 | PR 병합 | PR 닫힘
판정: 자동                # 자동 | 수동
판정사유: null
판정시각: 2026-11-10T15:40:00
미커밋: 0
요약: 완료                # 대기 | 완료 | 실패 (요약 전이면 null)
브랜치:
  - fix/12-login-redirect
이슈:
  - "#12"
PR:
  - "#34 열림"            # 열림 | 초안 | 병합됨 | 닫힘 | 확인불가
증거:
  - E3 14:52 fix/12-login-redirect
  - E7 15:31 https://github.com/o/r/pull/34
---

# 로그인 리다이렉트 수정

## 요약
## 룰 위반
- [high] S-temporal · src/auth/redirect.ts — 위반 내용 → 조치 (source: llm)
## 개선 내용
## 결정 사항
## 후속 작업
```

- 속성(frontmatter)은 Obsidian 속성 패널에서 그대로 보이도록 이름·값을 한글로 쓰고, 값은 문자열·숫자·날짜·문자열 목록만 쓴다(중첩 객체 없음). 내부 상태(JSON) 필드와의 대응: `세션ID`=sessionId, `세션`=session, `종료사유`=endReason, `상태`=status, `단계`=stage, `판정`=statusSource, `판정사유`=statusReason, `판정시각`=statusSetAt, `미커밋`=uncommitted, `요약`=summary, `브랜치`·`이슈`·`PR`=work, `증거`=evidence.
- `증거` 항목은 `<증거ID> <시각> <값>`. 시각은 세션 시작일과 같은 날이면 `HH:mm`, 다르면 `YYYY-MM-DD HH:mm`.
- 섹션 항목 형식(한 줄, 파싱 가능):
  `- [<severity>] <ruleId> · <파일> — <내용> → <조치> (source: <hook|llm|manual>)`
  타입별 필드가 다르면 `·`로 구분한 필드 순서를 타입 정의의 `fields` 순서로 맞춘다. 비어 있는 필드는 생략한다.
- 룰 위반 항목 검증 결과는 항목 끝에 `[invalid]` 또는 `[unregistered]`로 덧붙인다.

### `transcript.md`

- transcript(.jsonl)를 사람이 읽을 형태로 기계적으로 변환한다.
- 사용자 메시지와 Claude 응답은 그대로 옮긴다. 도구 호출은 도구 이름과 핵심 인자 한 줄로 줄인다(예: `Bash: npm test`). 도구 결과 본문은 넣지 않는다.
- 내부 상태의 오프셋을 써서 새로 추가된 줄만 덧붙인다.

### `INDEX.md`

- 진행중·계획 세션만 표로 보여준다. 열: 상태, stage, 작업(브랜치·PR), 마지막 활동, 세션 폴더 링크, 비고(`(수동)`, `확인 불가`, `커밋하지 않은 변경 N개`, `수동 지정 이후 새 증거 있음`).
- 같은 `work.branch`를 가진 세션은 한 묶음으로 보여준다.
- 매 상태 변경 때 전체를 다시 생성한다.

## 5. 상태 판정

### 5-1. 증거

| ID | 증거 | 감지 |
|---|---|---|
| E1 | 이슈 생성 | Bash `gh issue create` 결과 URL |
| E2 | 기존 이슈 연결 | `gh issue view/develop N`, 브랜치 이름의 번호, 커밋 메시지의 `#N` |
| E3 | 브랜치 생성 | `git switch -c`, `git checkout -b`, `git worktree add -b` (WorktreeCreate 훅은 워크트리 생성 자체를 대체하는 훅이라 쓰지 않는다. 워크트리 세션은 SessionStart의 E4로 브랜치를 잡는다) |
| E4 | 기존 브랜치에서 작업 | SessionStart 시 현재 브랜치가 기본 브랜치가 아님 |
| E5 | 커밋 | `git commit` 성공 |
| E6 | 푸시 | `git push` 성공 |
| E7 | PR 생성 | `gh pr create` 결과 URL |
| E8 | PR 상태 | `gh pr view <n> --json state,isDraft,mergedAt` |
| E10 | 커밋하지 않은 변경 | SessionEnd 시 `git status --porcelain` |

- 성공 판단: Bash 결과(`tool_response`)에는 종료 코드가 없다. 실패한 명령은 PostToolUseFailure로 들어오므로, **PostToolUse로 들어온 명령은 성공**으로 본다.
- E4는 단계를 올리지 않고 `work.branch`를 채우는 데만 쓴다. 브랜치를 체크아웃해 둔 채 질문만 한 세션이 진행중으로 분류되지 않게 하기 위해서다. 그 브랜치에서 커밋하면 E5로 단계 3이 된다.
- E9(세션 아카이브)는 감지할 수단이 없어 번호만 비워 둔다.
- 세션 아카이브: 아카이브를 알려주는 훅 이벤트가 없다(공식 문서 확인). 자동 판정에서 빼고, `/trail:status done`으로 대신한다.

### 5-2. 단계와 상태

| 단계 | stage | 조건 | status |
|---|---|---|---|
| 0 | `none` | 증거 없음 | closed |
| 1 | `issue` | E1 또는 E2만 | planned |
| 2 | `branch` | E3 | in-progress |
| 3 | `committed` | E5 (E6 포함) | in-progress |
| 4 | `pr-open` | E7, 또는 E8이 open/draft | in-progress |
| 5 | `pr-merged` | E8이 merged (`work`의 모든 PR) | done |
| 5' | `pr-closed` | E8이 머지 없이 closed (`work`의 모든 PR) | closed |

- 증거가 여러 개면 가장 높은 단계를 쓴다. PR이 여러 개면 모든 PR이 머지돼야 5, 하나라도 open이면 4.
- 자동 판정은 단계를 올리기만 한다. 예외는 5'.
- 같은 `work.branch`의 PR이 머지되면, 그 브랜치를 가진 다른 진행중 세션도 같이 갱신한다.
- E10만 있고 E5 이상이 없으면 closed로 두고 비고에 "커밋하지 않은 변경 N개"를 표시한다.
- `gh`가 없거나 인증이 안 되면 E8을 `unknown`으로 두고 마지막 단계를 유지한다. 비고에 "확인 불가"를 표시한다.

### 5-3. 수동 지정

- `/trail:status <planned|in-progress|done|closed|auto> [사유] [--session <id|폴더>]`
- 대상 기본값은 현재 세션이다.
- 수동 지정은 단계 순서와 무관하게 어느 상태로든 옮길 수 있다. summary.md 속성에는 `판정: 수동`, 사유, 시각을 기록한다.
- 수동 지정이 자동 판정보다 우선한다. 이후 새 증거는 `evidence`에만 쌓고 비고에 "수동 지정 이후 새 증거 있음"을 표시한다. `auto`로 해제하면 증거로 다시 판정한다.

### 5-4. 세션 생명주기 (`session` 필드)

| 값 | 판정 |
|---|---|
| active | SessionStart 이후, SessionEnd 전 |
| ended | SessionEnd 실행됨. 사유(`clear`, `resume`, `logout`, `prompt_input_exit`, `other`) 기록 |
| interrupted | 다음 SessionStart가 같은 프로젝트에서 SessionEnd 없이 마지막 활동 후 30분 넘게 지난 세션을 발견 |

`resume`으로 다시 열린 세션은 같은 폴더에 이어서 기록하고 `session: active`로 되돌린다.

## 6. 훅별 동작

| 훅 | 동작 | 제약 |
|---|---|---|
| SessionStart | 설정 로드. 세션 폴더와 내부 상태 생성(`resume`이면 기존 것 사용). E4 기록. interrupted 정리. 진행중 세션의 PR 상태 갱신(E8) | PR 조회는 `async: true`로 따로 실행 |
| PostToolUse (Bash) | 명령을 증거 패턴과 대조해 E1~E3, E5~E7 기록. 상태 재판정, 필요하면 폴더 이동. 실패한 명령은 PostToolUse로 오지 않으므로 별도 훅이 필요 없다 | 패턴이 안 맞는 명령은 즉시 종료 |
| Stop | transcript.md에 새 줄 덧붙이기. 마지막 활동 시각 갱신 | 차단하지 않음 |
| SessionEnd | transcript 마지막 변환, E10·E8 기록, 최종 판정, `session: ended`. `summary.mode: auto`면 요약 프로세스를 백그라운드로 띄움 | 예산 1.5초. 무거운 일은 하지 않음 |

### 공통 규칙

- 훅은 항상 exit 0으로 끝난다. 오류는 `${CLAUDE_PLUGIN_DATA}/trail.log`에 남긴다.
- `enabled: false`인 프로젝트에서는 즉시 종료한다.
- **재귀 방지**: 요약용 `claude -p`는 환경변수 `TRAIL_INTERNAL=1`로 실행하고, 모든 훅은 이 값이 있으면 즉시 종료한다.
- 같은 세션의 훅이 동시에 실행될 수 있으므로 내부 상태 파일은 잠금 파일로 보호한다.

## 7. 요약

- 실행: SessionEnd가 `summarize.mjs`를 분리된 백그라운드 프로세스로 띄우거나(`auto`), `/trail:summarize`로 실행한다.
- 입력: transcript.md, 증거 목록, 프로젝트의 타입 정의.
- 출력 요구: 제목, 요약 문단, 타입별 항목. 정해진 형식의 JSON으로 받아 스크립트가 summary.md를 쓴다. 상태는 요약 단계에서 바꾸지 않는다.
- LLM이 뽑은 항목은 `source: llm`. 룰 위반은 설정의 `rules`로 검증해 `[invalid]`, `[unregistered]`를 붙인다.
- 실패하면 summary.md의 본문을 비워 두고 frontmatter에 `요약: 실패`를 남긴다. `/trail:summarize`로 다시 시도할 수 있다.

## 8. 명령

| 명령 | 동작 |
|---|---|
| `/trail:status` | 5-3 수동 지정 |
| `/trail:note <type> <내용>` | 현재 세션 summary.md의 해당 섹션에 `source: manual` 항목 추가 |
| `/trail:summarize [--session]` | 요약 생성·재생성 |
| `/trail:refresh` | 프로젝트의 진행중 세션 PR 상태 재조회와 INDEX 재생성 |
| `/trail:init` | `templates/trail.yaml`을 `.claude/trail.yaml`로 복사 |

명령은 모두 플러그인의 `bin/trail` CLI를 호출한다(플러그인 `bin/`은 Bash PATH에 추가되고, `${CLAUDE_PLUGIN_ROOT}`는 Bash 환경에 없다). CLI는 세션 ID를 알 수 없으므로 "현재 세션"은 현재 프로젝트에서 `session: active`이면서 마지막 활동이 가장 최근인 세션으로 정한다. 에이전트가 자연어 요청("이 세션 완료로 표시해")을 받으면 같은 명령을 쓴다.

## 9. 가이드 (`GUIDE.md`)

플러그인은 규칙이나 타입의 내용을 정하지 않는다. 가이드에는 다음만 담는다.

- `.claude/trail.yaml` 항목 설명과 예시
- 타입 추가 방법과 필드 정의 방법
- 룰 ID 권장 형식(예: `P-` 원칙, `C-` 관심사, `S-` 세부 + kebab-case). 강제하지 않음
- 룰 ID 검증 3단계: 설정 없음(선택 항목) → `id_pattern`(형식 검증) → `index`(등록 검증, 미등록은 새 규칙 후보)

## 10. 테스트

- 단위 테스트: 증거 패턴 매칭(명령 문자열 → 증거), 단계·상태 판정표, 수동 지정 우선순위, transcript 변환(.jsonl 샘플 → md), 설정 병합, 프로젝트 이름 충돌.
- 통합 테스트: 훅 입력 JSON 샘플을 스크립트에 넣어 임시 저장소에 폴더가 생성·이동되는지 확인. `gh`는 가짜 실행 파일로 대체.
- 수동 확인: 실제 세션에서 브랜치 생성 → 커밋 → PR 생성 → 머지 후 `/trail:refresh`까지 흐름 확인.

## 11. 확인된 사실과 남은 위험

공식 문서(code.claude.com hooks, plugins-reference)로 확인함:
- 훅 공통 입력에 `session_id`, `transcript_path`, `cwd`가 있다.
- SessionEnd 예산은 1.5초이고, 훅별 timeout 설정으로 최대 60초까지 늘어난다.
- 훅에 `async: true` 옵션이 있다.
- Bash `tool_response`는 `stdout`, `stderr`, `interrupted`, `isImage`만 있고 종료 코드가 없다. 실패는 PostToolUseFailure로 들어온다.
- 세션 아카이브 이벤트는 없다.
- 플러그인 데이터 경로 `${CLAUDE_PLUGIN_DATA}`는 업데이트 후에도 유지된다.

남은 위험:
- transcript(.jsonl) 형식은 공개 사양이 아니어서 버전에 따라 바뀔 수 있다. 변환기는 모르는 줄을 건너뛴다.
- SessionEnd가 실행되지 않는 강제 종료는 interrupted 판정으로만 잡힌다.
- 요약 비용은 세션 수에 비례한다. `summary.mode: manual`로 끌 수 있다.
