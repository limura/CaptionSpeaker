#!/bin/sh

set -eu
repo=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
common=${CHIBI_TTS_ROOT:-"$repo/../ChibiTTSForChrome"}
revision=$(cat "$repo/CHIBI_TTS_REVISION")
if [ "$(git -C "$common" rev-parse HEAD)" != "$revision" ]; then
  printf '%s\n' "ChibiTTSForChrome を $revision に切り替えてください。" >&2
  exit 1
fi
if python3 -c 'import sys' >/dev/null 2>&1; then
  exec python3 "$common/scripts/package-extension.py" "$repo" "$@"
fi
exec python "$common/scripts/package-extension.py" "$repo" "$@"
