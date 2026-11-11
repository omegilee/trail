# Trail

Claude Code 세션의 대화 원문·요약·작업 상태를 Markdown으로 기록하는 플러그인입니다. 요약은 대화가 있을 때 최대 10분마다 증분 갱신되고, 작업 상태(**계획·진행중·중단·완료**)는 시간 규칙과 명시적 지정으로 정해집니다.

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
│   └── 로그인 수정_a1b2c3d4/          # <세션 제목>_<세션ID 앞 8자리>
│       ├── 로그인 수정_a1b2c3d4.md      # 요약: 상태·판정·요약시각(한글 속성) + 요약 + 섹션 항목
│       └── 로그인 수정_a1b2c3d4_원문.md # 대화 원문
```

## 명령

| 명령 | 설명 |
|---|---|
| `/trail:status <계획\|진행중\|중단\|완료\|auto> [사유] [--by 호출자]` | 작업 상태 직접 지정 / 자동으로 복귀 |
| `/trail:note <타입> <내용>` | 섹션 항목 추가 (`--rule`, `--severity`, `--file`) |
| `/trail:summarize` | 원문 전체로 요약 다시 만들기 |
| `/trail:sync` | 이 프로젝트의 밀린 요약 모두 갱신 |
| `/trail:init` | `.claude/trail.yaml` 템플릿 생성 |

요약 모델·주기·무활동 일수 같은 전역 기본값은 `claude plugin configure trail`로 바꿉니다.

프로젝트별 설정·타입·룰 ID는 [GUIDE.md](GUIDE.md)를 보세요.

## 개발

```bash
npm test
```

오류 로그: `~/.claude/plugins/data/<plugin-id>/trail.log`
