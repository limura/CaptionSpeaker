import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { pathToFileURL } from 'node:url';

// WebKit 上で本物の WASM / モデル / HTMLAudioElement を使う検証。
// 拡張 API のメッセージ配送だけ再現する。実際のSafari拡張の権限検証は別途必要。
const common = process.env.CHIBI_TTS_ROOT;
test('WebKit: offscreen/Web Audio なしで実際の合成音声を3倍速再生する', {skip:!common, timeout:90_000}, async t => {
  const {webkit} = await import(pathToFileURL(resolve(common,'node_modules/playwright/index.mjs')).href);
  const root = resolve('CaptionSpeaker');
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><button id="gesture">play</button>
<script>
window.events=[];window.pcmCount=0;window.wavs=[];window.playCalls=[];
const createURL=URL.createObjectURL;
URL.createObjectURL=function(blob){
 if(blob.type==='audio/wav')window.wavs.push(blob);
 return createURL.call(this,blob);
};
const play=HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play=function(){
 window.playCalls.push({rate:this.playbackRate,pitch:this.preservesPitch,volume:this.volume});
 return play.call(this);
};
window.AudioContext=function(){throw new Error('Web Audio must not be used');};
const listeners=[];
window.chrome={
 i18n:{getMessage:key=>key},
 storage:{sync:{get:(_,cb)=>cb({speechEngine:'chibi'})},onChanged:{addListener(){}}},
 runtime:{onMessage:{addListener:fn=>listeners.push(fn)},getURL:p=>new URL(p,location.href).href,
 sendMessage:async msg=>{
 const result=await (await import('/chibiSafariBackground.mjs')).handleSafariAudio(msg,{tab:{id:1},frameId:0,url:'https://m.youtube.com/watch?v=test'});
 if(result.pcm) window.pcmCount++;
 return result;
 }},
 tabs:{sendMessage:async()=>{}}
};
</script>
<script src="/chibiSafariPlayback.js"></script>
<script>
document.querySelector('#gesture').addEventListener('click',()=>{
 CaptionSafariPlayback.handle({action:'speak',id:1,text:'こんにちは。音声の読み上げができています。',voiceId:'mio',rate:3,volume:0.5},m=>events.push(m));
});
</script>`;
  const types={'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm','.gguf':'application/octet-stream','.tsv':'text/plain'};
  const server=createServer(async (req,res)=>{
    try {
      const path=new URL(req.url,'http://127.0.0.1').pathname;
      if(path==='/'){res.writeHead(200,{'content-type':'text/html'});res.end(html);return;}
      const file=resolve(root,'.'+path);
      if(!file.startsWith(root+sep)) throw Error('outside root');
      const body=await readFile(file);
      res.writeHead(200,{'content-type':types[extname(file)]??'application/octet-stream','content-length':body.length});
      res.end(body);
    }catch{res.writeHead(404);res.end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>server.close());
  const browser=await webkit.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.on('console',msg=>{if(msg.type()==='error') console.error(msg.text());});
  page.on('pageerror',err=>console.error(err));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.locator('#gesture').click();
  await page.waitForFunction(()=>events.some(e=>e.state==='playing'||e.state==='error'),{},{timeout:60_000});
  assert.equal(await page.evaluate(()=>events.find(e=>e.state==='error')?.error),undefined);
  assert.equal(await page.evaluate(()=>pcmCount),1);
  assert.deepEqual(await page.evaluate(()=>playCalls.at(-1)), {rate:3,pitch:true,volume:1});
  const wav=await page.evaluate(async()=>{
    const bytes=new DataView(await wavs.at(-1).arrayBuffer());
    let peak=0;for(let i=44;i<bytes.byteLength;i+=2)peak=Math.max(peak,Math.abs(bytes.getInt16(i,true)));
    return {peak,sampleRate:bytes.getUint32(24,true)};
  });
  assert.equal(wav.sampleRate,24000);
  assert.ok(wav.peak>100 && wav.peak<=16384, 'non-silent half-volume PCM');
  await page.waitForFunction(()=>events.some(e=>e.state==='finished'),{},{timeout:20000});
  assert.equal(await page.evaluate(()=>events.at(-1).state),'finished');
});

test('WebKit: 音量変更不可の設定ラベルと値は薄く、警告は読みやすいまま', {skip:!common, timeout:30000}, async t=>{
  const {webkit}=await import(pathToFileURL(resolve(common,'node_modules/playwright/index.mjs')).href);
  const browser=await webkit.launch({headless:true});t.after(()=>browser.close());
  const page=await browser.newPage();
  const html=(await readFile(resolve('CaptionSpeaker/options.html'),'utf8')).replace(/<script[^>]*>[\s\S]*?<\/script>/g,'');
  await page.setContent(html);
  const colors=await page.evaluate(()=>{
    const checkbox=document.querySelector('#isOverrideOriginalVolumeEnabled');
    const slider=document.querySelector('#overrideOriginalVolumeMagnification');
    const value=document.querySelector('#overrideOriginalVolumeMagnificationValue');
    const warning=document.querySelector('#originalVideoVolumeUnavailable');
    const before=getComputedStyle(checkbox.nextElementSibling).color;
    checkbox.disabled=slider.disabled=true;warning.hidden=false;
    return {before,after:getComputedStyle(checkbox.nextElementSibling).color,value:getComputedStyle(value).color,warning:getComputedStyle(warning).color};
  });
  assert.notEqual(colors.after,colors.before);
  assert.equal(colors.value,colors.after);
  assert.equal(colors.warning,colors.before);
});
