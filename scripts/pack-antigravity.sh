#!/bin/sh
# Antigravity용 설치 폴더를 만든다: pack-antigravity.sh [출력 상위 폴더] → <출력>/trail
# 저장소를 그대로 설치하면 .git·테스트까지 복사되고, Claude Code용 commands/가 동작하지 않는 스킬로 변환되므로
# 실행에 필요한 파일만 모은다. 이어서: agy plugin install <출력>/trail
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
out="${1:-${TMPDIR:-/tmp}/trail-antigravity}"
dest="$out/trail"
rm -rf "$dest"
mkdir -p "$dest"
cd "$root"
for p in .antigravity-plugin hooks.json antigravity bin scripts templates node_modules package.json README.md GUIDE.md; do
  [ -e "$p" ] && cp -R "$p" "$dest/"
done
rm -f "$dest/scripts/pack-antigravity.sh"
echo "$dest"
