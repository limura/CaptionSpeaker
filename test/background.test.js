const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// background.js を vm で読み込み、純粋なロジック関数を取り出して検証する。
// background.js は読み込み時に各種 chrome.* のリスナー登録などを行うため、
// それらを no-op でモックしておく(storage.sync.get はコールバックを呼ばない)。
function loadBackgroundEnvironment({ safari=false, missingRate=false } = {}) {
  const codePath = path.join(__dirname, "..", "CaptionSpeaker", "background.js");
  const source = fs.readFileSync(codePath, "utf8");

  const noop = () => {};
  const listener = { addListener: noop };
  const setIconCalls = [];
  let optionsOpened = 0, onInstalled;
  const chrome = {
    action: { onClicked: listener, setIcon: (arg) => setIconCalls.push(arg) },
    tabs: { onActivated: listener, query: noop, sendMessage: noop },
    runtime: { onMessage: listener, openOptionsPage: () => optionsOpened++, sendMessage: noop,
      getManifest: () => safari ? {background:{page:"chibiSafariBackground.html"}} : {background:{service_worker:"background.js"}},
      onInstalled: {addListener: callback => {onInstalled = callback;}} },
    commands: { onCommand: listener },
    storage: { sync: { get: (_, callback) => {if(missingRate) callback({});}, set: noop } },
    webRequest: { onCompleted: listener }
  };

  const context = {
    module: { exports: {} },
    exports: {},
    console,
    Number,
    URL,
    chrome
  };

  const wrapped = `${source}
module.exports = { shouldOpenOptionsForLegacyData, AssignPageActionIcon, isTimedTextRequest };`;

  vm.runInNewContext(wrapped, context, { filename: "background.js" });
  return { exports: context.module.exports, setIconCalls, get optionsOpened(){return optionsOpened;}, onInstalled };
}

test("shouldOpenOptionsForLegacyData opens options for missing or invalid rate", () => {
  const { exports: mod } = loadBackgroundEnvironment();
  // 未設定/不正値 → 設定ページを開く(true)
  assert.equal(mod.shouldOpenOptionsForLegacyData({}), true);
  assert.equal(mod.shouldOpenOptionsForLegacyData({ rate: 1.6 }), true);   // 数値(文字列でない)
  assert.equal(mod.shouldOpenOptionsForLegacyData({ rate: "0" }), true);   // 0以下
  assert.equal(mod.shouldOpenOptionsForLegacyData({ rate: "11" }), true);  // 10超
  // 正常な文字列の rate → 開かない(false)
  assert.equal(mod.shouldOpenOptionsForLegacyData({ rate: "1.6" }), false);
  assert.equal(mod.shouldOpenOptionsForLegacyData({ rate: "10" }), false);
});

test("AssignPageActionIcon picks the light icon when enabled and dark when disabled", () => {
  const { exports: mod, setIconCalls } = loadBackgroundEnvironment();
  mod.AssignPageActionIcon(1, true);
  mod.AssignPageActionIcon(1, false);
  mod.AssignPageActionIcon(1, undefined); // 未設定は既定で有効(明アイコン)
  assert.equal(setIconCalls[0].path["19"], "icon/Icon19.png");
  assert.equal(setIconCalls[1].path["19"], "icon/IconDark19.png");
  assert.equal(setIconCalls[2].path["19"], "icon/Icon19.png");
});

test("Safari の背景ページ再生成だけでは未保存の設定画面を開き直さない", () => {
  const h = loadBackgroundEnvironment({safari:true,missingRate:true});
  assert.equal(h.optionsOpened,0);
  h.onInstalled();
  assert.equal(h.optionsOpened,1);
});

test("timedtext 監視は www / m.youtube.com の正規エンドポイントに限定", () => {
  const {exports:mod} = loadBackgroundEnvironment();
  assert.equal(mod.isTimedTextRequest("https://m.youtube.com/api/timedtext?v=test"),true);
  assert.equal(mod.isTimedTextRequest("https://www.youtube.com/api/timedtext?v=test"),true);
  assert.equal(mod.isTimedTextRequest("https://www.youtube.com/api/timedtext-fake?v=test"),false);
  assert.equal(mod.isTimedTextRequest("https://www.youtube.com.evil.example/api/timedtext?v=test"),false);
  assert.equal(mod.isTimedTextRequest("https://evil.example@www.youtube.com/api/timedtext?v=test"),false);
});
