import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join,resolve,sep,extname} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=process.env.LEXIBIT_INTEGRATED_ROOT;
const common=process.env.CHIBI_TTS_ROOT;
const origin='https://huggingface.co/sizumita/lexibit-yomi/resolve/';
const caption='ケーキの1/4を食べた。';
async function worker(page) {
  await page.evaluate(()=>{
    window.playerWorker=new Worker(new URL('chibi/src/synthesis-worker.mjs',location.href),{type:'module'});
    window.render=()=>new Promise((resolve,reject)=>{
      playerWorker.onmessage=({data})=>data.error ? reject(Error(data.error)) : resolve({
        samples:data.audio.length, peak:data.audio.reduce((a,b)=>Math.max(a,Math.abs(b)),0),
      });
      playerWorker.onerror=reject;
      playerWorker.postMessage({id:1, voice:'mio', text:'ケーキの1/4を食べた。'});
    });
  });
  return page.evaluate(()=>render());
}
async function selectChibi(page) {
  await page.locator('#speechEngine').selectOption('chibi');
}
async function checkToggle(page, count) {
  const first=await worker(page);
  assert.ok(first.peak>0.01);
  assert.equal(count(),0);
  const button=page.locator('#lexibitDownload');
  assert.match(await button.textContent(),/LexiBit-Yomi/);
  assert.match(await page.locator('#lexibitSettings > p').first().textContent(),/LexiBit-Yomi/);
  await button.click();
  await page.locator('#lexibitEnabled').waitFor({state:'visible'});
  assert.equal(await page.locator('#lexibitEnabled').isChecked(),true);
  const after=await page.evaluate(()=>render());
  assert.ok(after.peak>0.01 && after.samples<first.samples);
  return {first,after};
}

test('Chromium: 実際の拡張設定で失敗から回復し、取得後はオフラインで再利用', {skip:!root || !common,timeout:90000}, async t=>{
  const {chromium}=await import(pathToFileURL(resolve(common,'node_modules/playwright/index.mjs')).href);
  const profile=await mkdtemp(join(tmpdir(),'caption-lexibit-integrated-'));
  function launch(){
    const ext=resolve(root,'Chrome');
    return chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext]});
  }
  let context=await launch();
  t.after(async()=>{await context.close();await rm(profile,{recursive:true,force:true});});
  async function openOptions(){
    const sw=context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const page=await context.newPage();
    await page.goto(new URL('options.html',sw.url()).href);
    await selectChibi(page);
    return page;
  }
  let page=await openOptions();
  let calls=0;
  const count=()=>calls;
  page.on('request',r=>{if(r.url().startsWith(origin)) calls++;});
  // 初回取得を失敗させ、設定・音声が現行のままか確認する。
  await page.route(url=>url.href.startsWith(origin),r=>r.fulfill({status:503}));
  await page.locator('#lexibitDownload').click();
  await page.locator('#lexibitSettings [role=status]').filter({hasText:/try again|お試しください/}).waitFor();
  assert.equal(await page.locator('#lexibitEnabled').isVisible(),false);
  await page.unrouteAll();
  calls=0;
  const {first,after}=await checkToggle(page,count);
  assert.equal(calls,2);
  await context.close();
  context=await launch();
  await context.setOffline(true);
  page=await openOptions();
  assert.equal(await page.locator('#lexibitEnabled').isChecked(),true);
  assert.deepEqual(await worker(page),after);
  await page.locator('#lexibitEnabled').uncheck();
  await page.waitForFunction(()=>!document.querySelector('#lexibitEnabled').disabled);
  assert.deepEqual(await page.evaluate(()=>render()),first);
  await page.locator('#lexibitEnabled').check();
  await page.waitForFunction(()=>!document.querySelector('#lexibitEnabled').disabled);
  assert.deepEqual(await page.evaluate(()=>render()),after);
  await page.locator('#lexibitRemove').click();
  await page.locator('#lexibitDownload').waitFor({state:'visible'});
  assert.deepEqual(await page.evaluate(()=>render()),first);
});

test('WebKit: Safariの資材で任意取得と同じWorkerでの音声切り替え', {skip:!root || !common,timeout:90000}, async t=>{
  const {webkit}=await import(pathToFileURL(resolve(common,'node_modules/playwright/index.mjs')).href);
  const base=resolve(root,'Safari','WebExtension');
  const types={'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm'};
  const server=createServer(async(req,res)=>{
    try{
      const path=new URL(req.url,'http://localhost').pathname;
      if(path==='/'){
        res.writeHead(200,{'content-type':'text/html'});
        return res.end(`<meta charset=utf-8><div id=chibiVoiceFields></div><script>window.chrome={i18n:{getUILanguage:()=>'en'}}</script><script type=module>import {mountLexibitOptions} from '/chibi/src/lexibit-options.mjs';await mountLexibitOptions();</script>`);
      }
      const file=resolve(base,'.'+path);
      if(!file.startsWith(base+sep)) throw Error('outside root');
      const data=await readFile(file);
      res.writeHead(200,{'content-type':types[extname(file)]??'application/octet-stream'});
      res.end(data);
    }catch{res.writeHead(404);res.end();}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(()=>server.close());
  const browser=await webkit.launch({headless:true}); t.after(()=>browser.close());
  const page=await browser.newPage();
  let calls=0; page.on('request',r=>{if(r.url().startsWith(origin)) calls++;});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await checkToggle(page,()=>calls);
  assert.equal(calls,2);
});
