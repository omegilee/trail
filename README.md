# Trail

Claude Code 세션의 대화 원문·요약·작업 상태를 Markdown으로 기록하는 플러그인입니다. 요약은 첫 응답 10초 뒤에 처음 만들어지고 그다음부터 대화가 있을 때 최대 10분마다 증분 갱신되며, 작업 상태(**계획·진행중·중단·완료**)는 시간 규칙과 명시적 지정으로 정해집니다.

## 설치

로컬 폴더에서 바로 불러오기:

```bash
claude --plugin-dir /path/to/trail
```

마켓플레이스에 올린 뒤에는 `/plugin install trail --marketplace <owner>/<repo>`로 설치합니다. Node.js 18 이상이 필요합니다.

## 기록 위치

```
~/trail/<project>/
├── INDEX.md                 # 진행중·계획 세션, 최근 활동순
├── planned/ in-progress/ dropped/ done/
│   └── 2026-11-10_1430_로그인 수정_a1b2c3d4/   # <시작 일시>_<세션 제목>_<세션ID 앞 8자리>
│       ├── summary_a1b2c3d4.md       # 상태·판정·요약시각(한글 속성) + 요약 + 섹션 항목
│       └── conversation_a1b2c3d4.md  # 대화 원문
└── retro/2026-11/           # 회고: 주차 문서(2026-11_1주차.md…) + 월간 요약 INDEX.md
```

모든 프로젝트를 합친 회고(`--all`)는 `~/trail/retro/` 아래에 같은 구조로 만들어집니다.

## 명령

| 명령 | 설명 |
|---|---|
| `/trail:status <계획\|진행중\|중단\|완료\|auto> [사유] [--by 호출자]` | 작업 상태 직접 지정 / 자동으로 복귀 |
| `/trail:note <타입> <내용>` | 섹션 항목 추가 (`--rule`, `--severity`, `--file`) |
| `/trail:summarize` | 원문 전체로 요약 다시 만들기 |
| `/trail:sync [--all \| --session <ID 앞부분\|폴더>] [--no-summary]` | Claude Code 대화 기록과 동기화: 빠진 세션 가져오기, 덜 옮겨진 대화 이어 옮기기, 밀린 요약 갱신. `--all`은 모든 프로젝트, `--session`은 세션 하나만 |
| `/trail:retro [--all] [--week \| --month \| --last 30d \| --from … --to …] [--no-llm]` | 주간·월간 회고 만들기(기본: 현재 프로젝트, 지난달). 달마다 `retro/YYYY-MM/` 폴더에 주차 문서와 월간 요약 `INDEX.md` |
| `/trail:init` | `.claude/trail.yaml` 템플릿 생성 |

요약 모델·주기·무활동 일수 같은 전역 기본값은 `claude plugin configure trail`로 바꿉니다.

프로젝트별 설정·타입·룰 ID는 [GUIDE.md](GUIDE.md)를 보세요.

## 개발

```bash
npm test
```

오류 로그: `~/.claude/plugins/data/<plugin-id>/trail.log`. 요약·회고가 실패하면 `claude` 실행 오류(예: 로그인 만료)나 형식에 맞지 않는 출력이 여기에 남습니다. 로그인이 만료됐으면 `claude auth login` 후 `trail sync --all`로 다시 요약합니다.
