# Trail

Claude Code 세션의 대화 원문·요약·상태를 Markdown으로 기록하는 플러그인입니다. 이슈·브랜치·커밋·PR을 증거로 세션을 **계획·진행중·완료·종료**로 자동 분류합니다.

## 설치

로컬 폴더에서 바로 불러오기:

```bash
claude --plugin-dir /path/to/trail
```

마켓플레이스에 올린 뒤에는 `/plugin install trail --marketplace <owner>/<repo>`로 설치합니다. Node.js 18 이상과, PR 상태 확인을 위한 `gh`(인증된 상태)가 필요합니다.

## 기록 위치

```
~/trail/<project>/
├── INDEX.md                 # 진행중·계획 세션, 브랜치별로 묶음
├── planned/ in-progress/ done/ closed/
│   └── 로그인 수정_a1b2c3d4/          # <세션 제목>_<세션ID 앞 8자리>
│       ├── 로그인 수정_a1b2c3d4.md      # 요약: 상태·단계·브랜치·PR·증거(한글 속성) + 요약 + 섹션 항목
│       └── 로그인 수정_a1b2c3d4_원문.md # 대화 원문
```

## 명령

| 명령 | 설명 |
|---|---|
| `/trail:status <planned\|in-progress\|done\|closed\|auto> [사유]` | 상태 직접 지정 / 자동 판정으로 복귀 |
| `/trail:note <타입> <내용>` | 섹션 항목 추가 (`--rule`, `--severity`, `--file`) |
| `/trail:summarize` | 요약 생성·재생성 |
| `/trail:refresh` | PR 상태 재조회, INDEX 갱신 |
| `/trail:init` | `.claude/trail.yaml` 템플릿 생성 |

프로젝트별 설정·타입·룰 ID는 [GUIDE.md](GUIDE.md)를 보세요.

## 개발

```bash
npm test
```

오류 로그: `~/.claude/plugins/data/<plugin-id>/trail.log`
