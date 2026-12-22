# LexiBit-Yomi（任意）

読み上げエンジンを chibi-tts にすると「読み方とアクセント」が表示されます。既定は chibi-yomi です。出典とライセンスを確認してから「LexiBit-Yomiを取得して使う」を押すと、LexiBit-Yomi Fast の辞書とモデル（合計1,854,490バイト）を取得します。取得前に字幕や小説などのテキストを送ることはなく、読み上げ処理も端末内で完結します。

固定リビジョン、サイズ、SHA-256、読み処理の初期化を検証した後でのみ切り替えます。失敗時は chibi-yomi のままです。取得後はオフラインで切り替えでき、不要ならデータを削除できます。ブラウザ間では同期しません。切り替えは次に生成する読み上げに適用されます。

JS、Wasm、NOTICE は拡張と一緒に配布します。CC BY-SA 4.0 の辞書・モデルは拡張本体に同梱しません。既存のWeb Speech、音声GGUF、字幕の取得、自動再生は変更しません。

## ローカル検証

- Chrome: 通常の `makeZip.sh` で作成したZIPを展開し、「パッケージ化されていない拡張機能を読み込む」で展開先を指定します。
- Safari: 通常の `scripts/package-safari.py` で生成するXcodeプロジェクトを使用します。
- 読みの比較には「ケーキの1/4を食べた。」と「人気のない通りを歩いた。」を同じ声で試します。
- 追加テスト: `CHIBI_TTS_ROOT=/path/to/ChibiTTSForChrome LEXIBIT_INTEGRATED_ROOT=/path/to/build node --test test/lexibitIntegration.test.mjs`。buildの下にChromeの展開先 `Chrome/` とSafari資材 `Safari/WebExtension/` を置きます。
