#!/bin/sh

set -eu
repo=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
exec python "${CHIBI_TTS_ROOT:-"$repo/../ChibiTTSForChrome"}/scripts/package-extension.py" "$repo"
