#!/bin/sh

if [ ! -f CaptionSpeaker/chibi/src/playback.mjs ] || [ ! -d CaptionSpeaker/chibi/models ]; then
  printf '%s\n' 'chibi-tts の資材がありません。README の生成手順を実行してください。' >&2
  exit 1
fi

rm -f CaptionSpeaker.zip
zip -r CaptionSpeaker.zip CaptionSpeaker/*.js CaptionSpeaker/*.mjs CaptionSpeaker/*.json CaptionSpeaker/_locales/*/messages.json CaptionSpeaker/icon/Icon*.png CaptionSpeaker/*.html CaptionSpeaker/chibi
