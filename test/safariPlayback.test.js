const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createHarness() {
  const messages = [], events = [], urls = [], listeners = {};
  let allowed = false, blockSpeech, contextCreations = 0;
  const player = {
    play() {
      if (!allowed) return Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
      queueMicrotask(() => this.onplaying?.());
      return Promise.resolve();
    },
    pause() {}, load() {}, removeAttribute() {},
  };
  function Audio() { return player; }
  function AudioContext() {
    contextCreations++;
    this.state = 'suspended';
    this.resume = () => { if (allowed) this.state = 'running'; return Promise.resolve(); };
    this.createGain = () => ({ gain: { value: 1 }, connect() {} });
    this.createMediaElementSource = () => ({ connect() {} });
  }
  const button = { style: {}, addEventListener(name, fn) { this[name] = fn; }, remove() { this.isConnected = false; } };
  const context = {
    console, Audio, AudioContext, Blob, Uint8Array, DataView, Float32Array, Math, Number, Promise, Error,
    crypto: { randomUUID: () => 'session' }, atob, URL: {
      createObjectURL: blob => { urls.push(blob); return 'blob:' + urls.length; },
      revokeObjectURL() {},
    },
    document: {
      createElement: () => button,
      body: { appendChild: b => { b.isConnected = true; } },
      addEventListener: (type, fun) => { listeners[type] = fun; },
    },
    chrome: {
      i18n: { getMessage: key => key },
      storage: { sync: { get: (_, cb) => cb({ speechEngine: 'chibi' }) }, onChanged: { addListener() {} } },
      runtime: {
        onMessage: { addListener: fn => { listeners.message = fn; } },
        sendMessage: async message => {
          messages.push(message);
          if (message.action === 'synthesize') {
            if (blockSpeech) await blockSpeech;
            return { pcm: Buffer.from([0x10,0x27,0xf0,0xd8,0xff,0x7f,0x00,0x80]).toString('base64'), sampleRate: 24000 };
          }
          if (message.action === 'plan') return { chunks: ['最初。','次。'] };
          return { ok: true };
        },
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../CaptionSpeaker/chibiSafariPlayback.js'),'utf8'), context);
  return {
    playback: context.CaptionSafariPlayback, player, messages, events, urls, listeners, button,
    get contextCreations() { return contextCreations; },
    unlock: async () => { allowed = true; await listeners.click({ isTrusted: true }); for(let i=0;i<8;i++) await Promise.resolve(); },
    send: fields => context.CaptionSafariPlayback.handle(fields, message => events.push({ ...message })),
    setBlock: p => { blockSpeech = p; },
  };
}
const flush = async () => { for(let i=0;i<30;i++) await Promise.resolve(); };

test('Safari: ユーザー操作まで生成を待ち、タップ後にPCMを再生する', async () => {
  const h = createHarness();
  h.send({action:'speak',id:1,text:'こんにちは',voiceId:'mio'});
  await flush();
  assert.equal(h.messages.length,0);
  assert.equal(h.button.isConnected,true);
  await h.unlock(); await flush();
  assert.equal(h.messages[0].action,'synthesize');
  assert.equal(h.messages[0].session,'session');
  assert.deepEqual(h.events.map(e=>e.state),['playing']);
  h.player.onended(); await flush();
  assert.deepEqual(h.events.map(e=>e.state),['playing','finished']);
});
test('Safari: 停止の後に完成した合成結果を再生しない', async () => {
  const h = createHarness();
  await h.unlock();
  let release;
  h.setBlock(new Promise(r=>{release=r;}));
  h.send({action:'speak',id:2,text:'途中',voiceId:'mio'});
  await flush();
  h.send({action:'stop'});
  release(); await flush();
  assert.deepEqual(h.events.map(e=>e.state),['finished']);
  assert.equal(h.messages.at(-1).action,'stop');
  assert.equal(h.urls.length,1); // 無音の初期化のみ
});
test('Safari: 停止中に再生を開始せず、再開時のみ次を読む', async () => {
  const h = createHarness(); await h.unlock();
  h.send({action:'pause'});
  h.send({action:'speak',id:3,text:'停止中',voiceId:'mio'});
  await flush(); assert.equal(h.messages.length,0);
  h.send({action:'resume'}); await flush();
  assert.equal(h.messages[0].action,'synthesize');
  assert.equal(h.events[0].state,'playing');
  h.send({action:'pause'}); await flush();
  assert.equal(h.events.at(-1).state,'paused');
  h.send({action:'resume'}); await flush();
  assert.equal(h.events.at(-1).state,'playing');
  h.player.onended(); await flush();
  assert.equal(h.events.at(-1).state,'finished');
});
test('Safari: 同期なしの長文は分割し、別の字幕へ移動したら中止する', async () => {
  const h = createHarness(); await h.unlock();
  h.send({action:'speak',id:4,text:'最初。次。',voiceId:'mio',whole:true});
  await flush();
  assert.deepEqual(h.messages.map(m=>m.action),['plan','synthesize']);
  h.player.onended(); await flush();
  assert.equal(h.messages.at(-1).text,'次。');
  h.send({action:'speak',id:5,text:'新しい字幕',interrupt:true,voiceId:'yamato'}); await flush();
  assert.ok(h.events.some(e=>e.id===4 && e.state==='finished'));
  assert.equal(h.messages.at(-1).text,'新しい字幕');
});

test('Safari: 3倍速をピッチ維持のaudio単体で再生し、音量はPCMに適用する', async () => {
  const h = createHarness(); await h.unlock();
  h.send({action:'speak',id:6,text:'高速',voiceId:'mio',rate:3,volume:0.5});
  await flush();
  assert.equal(h.contextCreations,0,'Web Audioに接続しない');
  assert.equal(h.player.playbackRate,3);
  assert.equal(h.player.preservesPitch,true);
  assert.equal(h.player.volume,1);
  const wav=new DataView(await h.urls.at(-1).arrayBuffer());
  assert.equal(wav.getUint32(24,true),24000);
  assert.deepEqual([44,46,48,50].map(i=>wav.getInt16(i,true)),[5000,-5000,16384,-16384]);
  h.player.onended(); await flush();
  assert.equal(h.events.at(-1).state,'finished');
});
test('Safari: 音量0と1でも速度は変えずPCMだけ調整する', async () => {
  const h=createHarness(); await h.unlock();
  for(const [id,volume,expected] of [[7,0,[0,0,0,0]],[8,1,[10000,-10000,32767,-32768]]]){
    h.send({action:'speak',id,text:'音量',voiceId:'mio',rate:2,volume});
    await flush(); const wav=new DataView(await h.urls.at(-1).arrayBuffer());
    assert.deepEqual([44,46,48,50].map(i=>wav.getInt16(i,true)),expected);
    assert.equal(h.player.playbackRate,2);
    h.player.onended(); await flush();
  }
});
