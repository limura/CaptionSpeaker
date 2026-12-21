const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadMobilePage(href) {
  const file = path.join(__dirname, "../CaptionSpeaker/contentScript.js");
  const source = fs.readFileSync(file, "utf8");
  let receive;
  const fetched = [];
  const observed = [];
  const document = {
    body: {},
    evaluate: () => ({ snapshotItem: () => null }),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const page = { href };
  const context = {
    URL, console, document,
    location: page,
    window: {
      location: page,
      navigator: { language: "ja-JP" },
      speechSynthesis: { getVoices: () => [] },
      addEventListener() {},
    },
    chrome: {
      runtime: { onMessage: { addListener: listener => { receive = listener; } } },
      storage: {
        sync: { get: (_keys, callback) => callback({ speechEngine: "chibi" }) },
        onChanged: { addListener() {} },
      },
    },
    MutationObserver: class {
      observe(target) { observed.push(target); }
    },
    XPathResult: { ORDERED_NODE_SNAPSHOT_TYPE: 7 },
    fetch: async url => {
      fetched.push(String(url));
      return { ok: true, text: async () => JSON.stringify({
        events: [{ tStartMs: 1000, segs: [{ utf8: "字幕" }] }],
      }) };
    },
    setTimeout, clearTimeout,
  };
  const api = vm.runInNewContext(source + "\n({state, GetVideoId, IsTargetUrlWithOption, FetchCaptionData});", context);
  return { ...api, fetched, observed, document, reportUrl: url => receive({ type: "url_accessed", url }) };
}

test("モバイル版の動画URLを認識し、ページ遷移を監視する", async () => {
  const url = "https://m.youtube.com/watch?si=share&v=abc123#player";
  const page = loadMobilePage(url);
  assert.equal(page.IsTargetUrlWithOption(url, {}), true);
  assert.equal(page.GetVideoId(), "abc123");
  await new Promise(setImmediate);
  assert.deepEqual(page.observed, [page.document.body]);
  assert.equal(page.IsTargetUrlWithOption("https://m.youtube.com/live/abc123?si=share", {}), true);
  assert.equal(page.IsTargetUrlWithOption("https://m.youtube.com/embed/abc123", { isDisableSpeechEmbeddedSite: true }), false);
  assert.equal(page.IsTargetUrlWithOption("https://m.youtube.com/embed/abc123", {}), true);
  assert.equal(page.IsTargetUrlWithOption("http://m.youtube.com/watch?v=abc123", {}), false);
  assert.equal(page.IsTargetUrlWithOption("https://m.youtube.com.example.org/watch?v=abc123", {}), false);
});

test("モバイル版の字幕URLをメッセージから受け取り、該当動画の字幕だけ取得する", async () => {
  const page = loadMobilePage("https://m.youtube.com/watch?v=abc");
  page.reportUrl("https://m.youtube.com/api/timedtext?lang=en&v=abc&fmt=json3");
  page.reportUrl("https://www.youtube.com/api/timedtext?v=abc123&lang=en");
  page.reportUrl("https://www.youtube.com/api/timedtext-extra?v=abc");
  page.reportUrl("http://m.youtube.com/api/timedtext?v=abc");
  page.reportUrl("https://m.youtube.com.evil.example/api/timedtext?v=abc");
  page.reportUrl("https://evil.example/?url=https://www.youtube.com/api/timedtext?v=abc");
  await page.FetchCaptionData();
  assert.deepEqual(page.fetched, ["https://m.youtube.com/api/timedtext?lang=en&v=abc&fmt=json3&tlang=ja"]);
  assert.equal(page.state.currentVideoId, "abc");
  assert.equal(page.state.captionData["0:01"].segment, "字幕");
});
