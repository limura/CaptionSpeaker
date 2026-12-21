# CaptionSpeaker の Safari 開発ビルド

Chrome 用の manifest と配布 ZIP は従来どおりです。Safari 向けビルドでは同じ拡張資材を別フォルダに生成し、`offscreen` 権限を外します。字幕処理とモデル・辞書は共通です。Safari 側は非永続の背景ページで音声合成し、字幕のあるフレームや試聴画面で HTMLAudioElement 単体を使って再生します。音量はPCMに適用し、速度とピッチ補正はSafari標準に任せます。Web Audio経由では高速再生が無音になるため使用しません。共通ライブラリの `supportsPlayback` を使って offscreen なしでも設定を表示します。

## 生成

1. `CaptionSpeaker-Safari` と同じ階層に `ChibiTTSForChrome` を置き、CaptionSpeaker の `CHIBI_TTS_REVISION` に書かれたコミットをチェックアウトします。
2. `ChibiTTSForChrome` 側で `npm ci` を実行します。初回はモデル・辞書の取得にネット接続が必要です。
3. CaptionSpeaker 側で以下を実行します。

```sh
python3 scripts/package-safari.py
```

Xcode 用の `CaptionSpeakerSafari.xcodeproj` が `.safari-build/` 以下に生成されます。既存の出力先は上書きしません。再生成時は `--output .safari-build-next` のように別の出力先を選べます。`--resources-only` を付けると拡張資材だけを生成します。

## Mac と iPhone で確認

Xcode で生成したプロジェクトを開き、macOS または iOS 向けのスキームを選んで実行します。実機に入れる場合は通常の開発用署名が必要です。Safari の拡張機能設定で CaptionSpeaker を有効にし、YouTube へのアクセスを許可します。設定画面で chibi-tts を選び、日本語字幕のある動画で確認してください。

今回生成した Xcode プロジェクトの iOS 最低バージョンは 17.0 です。同梱の chibi-tts は WebAssembly SIMD を使います。[Safari 16.4](https://webkit.org/blog/13966/webkit-features-in-safari-16-4/) より前の Safari は対象外です。Safari 版の音声再生を開始するには、動画ページ内でタップまたはクリックが必要な場合があります。

拡張の許可・実際の YouTube 字幕取得・実機での発話は、アプリのビルド成功とは別に確認してください。

## テスト

```sh
npm test
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s test -p 'test_safari_package.py'
```
