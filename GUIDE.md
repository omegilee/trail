# Trail 프로젝트 가이드

Trail은 플러그인(전역)으로 동작하고, **규칙과 세부 타입의 내용은 각 프로젝트가 정합니다.** 플러그인은 형식과 기본값만 제공합니다. 설정이 없어도 기본값으로 동작합니다.

## 설정 파일

프로젝트의 `.claude/trail.yaml`. `/trail:init`으로 주석 달린 템플릿을 만들 수 있습니다.

| 항목 | 기본값 | 설명 |
|---|---|---|
| `enabled` | `true` | `false`면 이 프로젝트에서 훅이 아무것도 하지 않습니다. |
| `storage` | `~/trail` | 기록 저장소 루트. 상대 경로는 프로젝트 루트 기준. |
| `project` | git 루트 폴더 이름 | 저장소 안 프로젝트 폴더 이름. 다른 경로가 같은 이름을 쓰면 `<이름>-<해시 4자리>`가 됩니다. |
| `summary.mode` | `auto` | `auto`: 세션 종료 후 백그라운드에서 `claude -p`로 요약. `manual`: `/trail:summarize`로만. |
| `summary.model` | `claude-haiku-5-5` | 요약 모델. |
| `types` | 기본 4개 | 섹션 타입 추가·라벨 변경. |
| `rules` | 없음 | 룰 ID 검증 설정. |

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

## 상태

| 상태 | 폴더 | 자동 판정 근거 |
|---|---|---|
| 계획 | `planned/` | 이슈만 생성·연결됨 |
| 진행중 | `in-progress/` | 브랜치 생성, 커밋·푸시, PR 열림 |
| 완료 | `done/` | 세션의 모든 PR이 머지됨 |
| 종료 | `closed/` | 증거 없음, 또는 PR이 머지 없이 닫힘 |

자동 판정과 다르게 하려면 `/trail:status <상태> [사유]`. 수동 지정은 새 증거가 생겨도 유지되고(INDEX에 표시), `/trail:status auto`로 해제합니다.

## 요약 문서 속성

요약 문서(`<세션 제목>_<세션ID>.md`) 맨 위 속성(frontmatter)은 Obsidian 속성 패널에서 바로 읽히도록 한글 이름·값과 문자열 목록만 씁니다.

| 속성 | 값 |
|---|---|
| `세션ID`, `프로젝트` | 세션 ID, 프로젝트 폴더 이름 |
| `시작`, `종료` | 날짜·시간(`2026-11-10T14:30:00`). 진행 중이면 `종료`는 비어 있음 |
| `세션` | 진행중 · 종료됨 · 중단됨 |
| `종료사유` | Claude Code가 알려 준 종료 사유(`prompt_input_exit`, `clear` 등) |
| `상태` | 계획 · 진행중 · 완료 · 종료 |
| `단계` | 없음 · 이슈 · 브랜치 · 커밋 · PR 열림 · PR 병합 · PR 닫힘 |
| `판정`, `판정사유`, `판정시각` | 자동 · 수동, 수동 지정 사유, 상태가 정해진 시각 |
| `미커밋` | 세션 종료 때 커밋하지 않은 변경 파일 수 |
| `요약` | 대기 · 완료 · 실패 · 재작성 대기(재개한 세션, 끝날 때 다시 요약) (요약 전이면 비어 있음) |
| `브랜치`, `이슈`, `PR` | 목록. 예: `fix/12-login`, `#12`, `#34 병합됨` |
| `증거` | 목록. `<증거ID> <시각> <값>`, 예: `E5 14:54 fd7e252` |

## 이름 규칙

세션 폴더와 문서 이름은 `<세션 제목>_<세션ID 앞 8자리>`입니다. 예: `내용 확인_e7f82151/내용 확인_e7f82151.md`, `내용 확인_e7f82151_원문.md`.

세션 제목은 Claude Code 사이드바에 보이는 이름과 같습니다. 우선순위: 앱에서 붙인·바꾼 이름(custom-title) > 자동 제목(ai-title) > 요약 단계의 제목 > `제목 없음`. 제목이 바뀌면 폴더·문서 이름도 따라 바뀝니다. 파일 이름에 못 쓰는 문자(`/ \ : * ? " < > |`)는 공백으로 바꾸고 60자로 자릅니다.
