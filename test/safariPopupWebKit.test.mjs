import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";

// 実際のWebKitでメニューの見た目・タップ・設定ページ呼び出しを確認。
// 拡張APIだけモックし、署名アプリでの呼び出しは実機で確認する。
const common=process.env.CHIBI_TTS_ROOT;
test("WebKit: iPadメニューのタップで同期設定を書き換え、設定を開く",
 {skip:!common, timeout:30_000}, async t=>{
 const {webkit}=await import(pathToFileURL(resolve(common,"node_modules/playwright/index.mjs")).href);
 const browser=await webkit.launch({headless:true});
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:220,height:400},hasTouch:true});
 const html=await readFile("CaptionSpeaker/safariPopup.html","utf8");
 const script=await readFile("CaptionSpeaker/safariPopup.js","utf8");
 await page.setContent(html.replace('<script src="safariPopup.js"></script>',""));
 await page.evaluate(()=>{
   window.enabled=true;
   window.opened=0;
   window.chrome={
     i18n:{getMessage:k=>({SafariPopupEnabled:"字幕を読み上げる",SafariPopupSettings:"設定",SafariPopupError:"エラー"}[k]??k)},
     storage:{sync:{get:async()=>({isEnabled:window.enabled}),set:async state=>{window.enabled=state.isEnabled;}},onChanged:{addListener(){}}},
     action:{setIcon:async()=>{}},
     runtime:{openOptionsPage:async()=>{window.opened++;}}
   };
 });
 await page.addScriptTag({content:script});
 const check=page.getByRole("checkbox",{name:"字幕を読み上げる"});
 await check.waitFor();
 assert.equal(await check.isChecked(),true);
 await check.tap();
 assert.equal(await page.evaluate(()=>window.enabled),false);
 await check.tap();
 assert.equal(await page.evaluate(()=>window.enabled),true);
 await page.getByRole("button",{name:"設定"}).tap();
 assert.equal(await page.evaluate(()=>window.opened),1);
});
