# Trail 프로젝트 가이드

Trail은 플러그인(전역)으로 동작하고, **규칙과 세부 타입의 내용은 각 프로젝트가 정합니다.** 플러그인은 형식과 기본값만 제공합니다. 설정이 없어도 기본값으로 동작합니다.

## 설정 파일

프로젝트의 `.claude/trail.yaml`. `/trail:init`으로 주석 달린 템플릿을 만들 수 있습니다.

| 항목 | 기본값 | 설명 |
|---|---|---|
| `enabled` | `true` | `false`면 이 프로젝트에서 훅이 아무것도 하지 않습니다. |
| `storage` | `~/trail` | 기록 저장소 루트. 상대 경로는 프로젝트 루트 기준. |
| `project` | git 루트 폴더 이름 | 저장소 안 프로젝트 폴더 이름. 다른 경로가 같은 이름을 쓰면 `<이름>-<해시 4자리>`가 됩니다. |
| `summary.mode` | `auto` | `auto`: 대화가 있으면 최대 `interval_minutes`분마다 백그라운드 증분 요약. `manual`: `/trail:summarize`·`/trail:sync`로만. |
| `summary.model` | `claude-haiku-5-5` | 요약 모델(현재 가장 저렴한 모델). |
| `summary.interval_minutes` | `10` | 요약 갱신 주기. 첫 요약은 이 값과 상관없이 첫 응답 10초 뒤에 합니다. |
| `timing.idle_drop_days` | `3` | 마지막 활동 후 이 일수가 지나면 중단. |
| `timing.idle_done_days` | `7` | 마지막 활동 후 이 일수가 지나면 완료. |
| `types` | 기본 4개 | 섹션 타입 추가·라벨 변경. |
| `rules` | 없음 | 룰 ID 검증 설정. |
| `retro.model` | `summary.model` | 회고 모델. |

### 전역 기본값

요약 모델·주기·모드와 무활동 일수는 모든 프로젝트에 적용할 전역 기본값을 둘 수 있습니다. 우선순위는 **프로젝트 `.claude/trail.yaml` > 전역 > 내장 기본값**이고, 잘못된 값(0·음수·숫자 아님·빈 문자열)은 무시하고 다음 순위를 씁니다.

```bash
claude plugin configure trail
```

전역 키: `summary_model`, `summary_interval_minutes`, `summary_mode`, `idle_drop_days`, `idle_done_days`.

## 섹션 타입

기본 타입과 필드 순서:

| 키 | 라벨 | 필드 |
|---|---|---|
| `rule-violation` | 룰 위반 | severity, ruleId, file, content, action |
| `improvement` | 개선 내용 | target, change, reason |
| `decision` | 결정 사항 | decision, alternatives, reason |
| `follow-up` | 후속 작업 | task, priority, issue |

타입을 추가하려면 키와 라벨, 필요하면 필드 순서를 적습니다.

```yaml
types:
  perf-issue: { label: 성능 이슈, fields: [target, metric, before, after] }
  decision: { label: 설계 결정 }   # 기본 타입 라벨 변경
```

항목은 한 줄로 기록되고, 필드는 ` · `로 구분됩니다. 끝에 출처가 붙습니다.

```markdown
- [high] S-temporal · src/a.ts — 트레이스 누락 → 수정 (source: llm)
- api · p95 · 800ms · 200ms (source: manual)
```

출처: `llm`(요약 단계에서 대화로부터 추출), `manual`(`/trail:note`로 직접 기록). 요약을 다시 만들어도 `manual` 항목은 보존됩니다.

## 룰 ID

플러그인은 룰 ID를 만들지 않습니다. 프로젝트의 규칙 체계를 그대로 참조합니다.

**권장 형식** (강제하지 않음): 계층 접두사 + kebab-case

- `P-` 원칙 (예: `P-single-responsibility`)
- `C-` 관심사 (예: `C-auth-session`)
- `S-` 세부 (예: `S-temporal`)

**검증 3단계**

| 설정 | 동작 |
|---|---|
| 없음 | ruleId는 선택 항목. 검증하지 않습니다. |
| `rules.id_pattern` | 정규식에 맞지 않으면 항목 끝에 `[invalid]`. |
| `rules.index` | 규칙 목록 YAML에 없으면 `[unregistered]`. 새 규칙 후보로 볼 수 있습니다. |

`rules.index` 파일은 형식을 강제하지 않습니다. 최상위 키, `id` 필드, 문자열 목록 값을 모두 ID로 인식합니다.

```yaml
# rules/INDEX.yaml 예시
S-temporal: { file: rules/specifics/temporal.md }
rules:
  - id: C-auth-session
```

## 작업 상태

| 상태 | 폴더 | 정해지는 경우 |
|---|---|---|
| 계획 | `planned/` | 명시적 지정 |
| 진행중 | `in-progress/` | 새 세션의 기본값, 명시적 지정 |
| 중단 | `dropped/` | 마지막 활동 후 3일 무활동(자동), 명시적 지정 |
| 완료 | `done/` | 마지막 활동 후 7일 무활동(자동), 명시적 지정 |

- Trail이 스스로 정하는 것은 기본값과 시간 규칙뿐입니다. 이슈·브랜치·커밋·PR은 판단하지 않습니다.
- 활동은 Q&A(질문 제출, 응답 완료)만 셉니다. `마지막활동`이 시간 규칙의 기준입니다.
- 시간 규칙은 세션이 시작될 때 같은 프로젝트의 기록을 훑어 적용합니다. 자동으로 중단·완료된 세션에서 다시 대화하면 진행중으로 돌아옵니다.
- 명시적으로 지정한 상태는 시간 규칙이 덮어쓰지 않습니다. `auto`로 해제합니다.

### 외부에서 상태 지정하기 (다른 플러그인·스킬)

PR 머지 같은 판단은 다른 플러그인이나 스킬이 하고, 결과만 Trail에 알려 줍니다.

```bash
trail status <계획|진행중|중단|완료|auto> [사유] [--by <호출자>] [--session <ID>]
```

- 세션 안 Bash에서 부르면 현재 세션이 대상입니다.
- 세션 밖(다른 플러그인의 훅 등)에서는 `trail`이 PATH에 없으므로 `node <Trail 경로>/bin/trail status …`로 부르고, 훅 입력의 `session_id`를 `--session`으로 넘깁니다.
- `--by`로 넘긴 이름이 요약 문서의 `판정`에 남습니다. 예: `trail status 완료 "PR #34 머지" --by pr-watch`

## 요약 갱신

- 첫 요약은 첫 응답 10초 뒤, 그다음은 최대 `interval_minutes`분마다 새 대화만 **증분 요약**합니다.
- 요약은 결론을 첫 줄에, 근거·해석·한계는 필요할 때만 짧게 씁니다. 수치는 표로, 출처 링크는 그대로 남깁니다.
- 대화 중 섹션 타입(룰 위반·결정 사항 등)에 해당하는 내용은 그 섹션 항목이 됩니다. `/trail:note`로 남긴 항목은 보존됩니다.
- 종료 신호가 없는 경우(데스크톱 등) 밀린 요약은 다음 세션 시작이나 다음 질문 때 처리합니다. Obsidian에서만 볼 때는 `trail sync`로 맞춥니다.
- 실패하면 `요약: 실패`가 되고 이유는 `trail.log`에 남습니다. `claude` CLI 로그인 만료가 흔한 원인이며, `claude auth login` 후 `trail sync --all`로 다시 요약합니다.

## 세션 목록 동기화

`trail sync`는 Claude Code 대화 기록(`~/.claude/projects/`)을 기준으로 Trail 기록을 맞춥니다.

- Trail에 없는 세션을 가져오고(대화 없는 기록 제외), 있는 세션은 늘어난 대화만 옮긴 뒤 밀린 요약을 갱신합니다.
- 가져온 세션의 `마지막활동`은 대화 기록의 마지막 시각이라, 오래된 세션은 시간 규칙으로 중단·완료가 됩니다.
- 기본은 현재 프로젝트. 옵션: `--all` 모든 프로젝트(Trail이 꺼진 프로젝트 제외), `--session <ID 앞 8자리|폴더 이름>` 세션 하나, `--no-summary` LLM 호출 생략.

```bash
trail sync --all --no-summary   # 처음 한 번 전체 가져오기(비용 없음)
trail sync --session 65eb00e8   # 세션 하나만
```

## 회고

요청할 때만 만듭니다(`trail retro`, 세션 안에서는 `/trail:retro`). Claude 앱 회고에 빠지는 로컬 Claude Code 세션을 돌아봅니다.

```bash
trail retro                        # 현재 프로젝트, 지난달
trail retro --week                 # 지난주 (--week 2026-W46처럼 지정 가능)
trail retro --all --month 2026-11  # 모든 프로젝트, 11월
trail retro --last 30d             # 최근 30일 (별도 파일)
trail retro --no-llm               # 수치·모음만 (LLM 비용 없음)
```

| 항목 | 내용 |
|---|---|
| 대상 세션 | 기간 안에 질문이 하나라도 있는 세션. 수치는 질문 시각 기준 |
| 파일 | `retro/2026-11/` 폴더에 주차 문서 `2026-11_1주차.md`…와 월간 요약 `INDEX.md`. 전체 회고는 `<저장소>/retro/`, `--last`·`--from/--to`는 `retro/기간_<시작>_<끝>.md` |
| 달을 걸친 주 | 목요일이 속한 달의 폴더 |
| 구성 | 헤드라인 → 한 일 → 수치 → 결정 사항·후속 작업(접힌 콜아웃) → 방식 개선 |
| 한 일·방식 개선 | 결론 한 문장 → 프로젝트별 한 줄 → 주차 문서는 프로젝트 → 작업, 월간은 주차 → 프로젝트 → 핵심 작업 |
| 링크 | 세션은 `[[summary_<ID>]]`, 월간의 주차는 주차 문서 링크 |
| 다시 실행 | 표시(`<!-- trail:… -->`) 안만 교체, 직접 쓴 메모는 유지 |
| LLM | 세션 요약만 넣고 한 번 호출. 모델은 `retro.model`(없으면 `summary.model`). 실패하면 수치·모음만 쓰고 이유는 `trail.log` |

## 요약 문서 속성

요약 문서(`summary_<해시>.md`) 맨 위 속성(frontmatter)은 Obsidian 속성 패널에서 바로 읽히도록 한글 이름·값만 씁니다.

| 속성 | 값 |
|---|---|
| `세션ID`, `프로젝트` | 세션 ID, 프로젝트 폴더 이름 |
| `시작`, `마지막활동` | 세션 시작 시각, 마지막 Q&A 시각 |
| `상태` | 계획 · 진행중 · 중단 · 완료 |
| `판정` | 기본 · 자동(시간) · 수동 · `<호출자>` |
| `판정사유`, `판정시각` | 지정 사유 또는 `3일 무활동` 등, 상태가 정해진 시각 |
| `요약`, `요약시각` | 대기 · 완료 · 실패, 마지막으로 요약한 시각(실패 이유는 `trail.log`) |

## 프로젝트 분류와 Inbox

- git 저장소에서 연 세션은 그 저장소(루트 폴더 이름)로 분류합니다.
- git이 아니어도 `.claude/trail.yaml`이 있는 폴더는 독립 프로젝트입니다.
- 둘 다 아닌 곳(홈·임시·다운로드 폴더 등)에서 연 세션은 `<저장소>/Inbox/`에 모입니다. 같은 이름의 git 저장소(`Inbox`)가 있으면 그 저장소는 `Inbox-<해시>`로 따로 기록됩니다.
- 대화가 한 번도 오가지 않은 세션은 어디에도 파일을 만들지 않습니다.

## 이름 규칙

- 세션 폴더: `<시작 일시 YYYY-MM-DD_HHmm>_<세션 제목>_<세션ID 앞 8자리>`. 안에 `summary_<ID 8자리>.md`와 `conversation_<ID 8자리>.md`. 예: `2026-11-10_1430_내용 확인_e7f82151/`.
- 시작 일시가 앞이라 Obsidian에서 파일 이름순 정렬이 곧 날짜순입니다.
- 세션 제목 우선순위: 앱에서 붙인 이름 > 자동 제목 > 요약 제목 > `제목 없음`. 제목이 바뀌면 폴더·문서 이름도 바뀝니다. 예전 이름 형식의 폴더는 `trail sync` 때 새 이름으로 옮겨집니다.
- 파일 이름에 못 쓰는 문자(`/ \ : * ? " < > |`)는 공백으로 바꾸고 60자로 자릅니다.
