---
name: trail-summarize
description: 현재 세션의 Trail 요약 문서를 원문 전체로 다시 만든다. 사용자가 /trail-summarize 를 부를 때 쓴다.
disable-model-invocation: true
---

# trail-summarize

사용자가 준 인자를 그대로 붙여 다음 명령을 워크스페이스 폴더에서 실행하고, 출력을 그대로 보고하라. 출력을 고치거나 덧붙이지 말 것.

```bash
TRAIL_AGENT=antigravity node "$HOME/.gemini/config/plugins/trail/bin/trail" summarize <인자>
```

- 인자 형식: `summarize [--session <ID 앞부분|폴더>]`
- `trail`은 PATH에 없으므로 위처럼 `node`로 플러그인의 `bin/trail`을 부른다.
- 플러그인을 워크스페이스에 직접 두었다면(`.agents/plugins/trail`) 경로를 `TRAIL_AGENT=antigravity node .agents/plugins/trail/bin/trail`로 바꾼다.
- 대상 세션을 따로 지정하지 않으면 이 프로젝트에서 가장 최근에 활동한 세션(지금 대화)이 대상이다.
