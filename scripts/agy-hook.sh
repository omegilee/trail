#!/bin/sh
# Antigravity 훅 진입점: agy-hook.sh <스크립트 이름> <이벤트>
# 앱이 띄운 훅은 PATH가 짧아 node를 못 찾을 수 있어 흔한 설치 위치와 Antigravity에 동봉된 node(agy-node)를 차례로 찾는다.
# 어떤 경우에도 exit 0과 응답 JSON(Stop은 decision 필수)을 낸다.
script="$1"; event="$2"
fallback='{}'; [ "$event" = "Stop" ] && fallback='{"decision":"stop"}'
dir=$(cd "$(dirname "$0")" && pwd) || { echo "$fallback"; exit 0; }

find_node() {
  command -v node 2>/dev/null && return 0
  for n in /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.volta/bin/node" "$HOME/.local/bin/node"; do
    [ -x "$n" ] && { echo "$n"; return 0; }
  done
  n=$(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | tail -1)
  [ -n "$n" ] && [ -x "$n" ] && { echo "$n"; return 0; }
  n="$HOME/Library/Application Support/Antigravity/bin/agy-node"
  [ -x "$n" ] && { echo "$n"; return 0; }
  return 1
}

node_bin=$(find_node) || { echo "$fallback"; exit 0; }
"$node_bin" "$dir/$script" "--agy=$event" || echo "$fallback"
exit 0
