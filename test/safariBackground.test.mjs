import test from 'node:test';
import assert from 'node:assert/strict';
import { createSafariSynthesisHost, pcm16Base64 } from '../CaptionSpeaker/chibiSafariBackground.mjs';

const sender = { tab:{id:1}, frameId:0, url:'https://m.youtube.com/watch?v=v' };
const preview = { url: 'safari-web-extension://test/options.html' };
const input = { session:'one', sequence:1, action:'synthesize', text:'こんにちは', voiceId:'mio' };
function harness() {
  const requests=[], superseded=[];
  let complete;
  const host = createSafariSynthesisHost({
    resolveVoice: async id => ({voice:id}),
    resolvePreview: async ({voice, modelId}) => ({voice, modelId}),
    isPreview: s => s.url === preview.url,
    synthesize: req => new Promise((resolve,reject) => { requests.push(req); complete={resolve,reject}; }),
    cancel: () => complete?.reject(new Error('cancelled')),
    supersede: (s, session) => superseded.push([s.tab.id,session]),
  });
  return {host,requests,superseded,get complete(){return complete;}};
}
const flush = () => Promise.resolve().then(()=>Promise.resolve());
test('Safari synthesis accepts only trusted YouTube frames or extension preview',async()=>{
  const h=harness();
  await assert.rejects(h.host.handle(input,{...sender,url:'https://evil.example/'}), /sender/i);
  await assert.rejects(h.host.handle({...input,preview:true},sender), /sender/i);
  const p=h.host.handle(input,sender);
  await flush();
  assert.equal(h.requests[0].voice,'mio');
  h.complete.resolve({audio:new Float32Array([0,.5,-.5]),sampleRate:24000});
  const result=await p;
  assert.equal(result.pcm,pcm16Base64(new Float32Array([0,.5,-.5])));
  assert.equal(result.sampleRate,24000);
});
test('Safari synthesis stop is scoped to the current page session',async()=>{
  const h=harness();
  const p=h.host.handle(input,sender);
  await flush();
  await h.host.handle({action:'stop',session:'other',sequence:10},sender);
  h.complete.resolve({audio:new Float32Array([.5]),sampleRate:24000});
  assert.ok((await p).pcm);
  const next=h.host.handle({...input,sequence:2},sender);
  const caught=assert.rejects(next,/cancelled/i);
  await flush();
  await h.host.handle({action:'stop',session:'one',sequence:3},sender);
  await caught;
});
test('Safari synthesis switches between frames and previews, cancelling stale synthesis',async()=>{
  const h=harness();
  const p=h.host.handle(input,sender);
  const caught=assert.rejects(p,/cancelled/i);
  await flush();
  const q=h.host.handle({...input,session:'two',preview:true,voice:0,modelId:'hash'},preview);
  await caught; await flush();
  assert.deepEqual(h.superseded,[[1,'one']]);
  assert.equal(h.requests.at(-1).voice,0);
  h.complete.resolve({audio:new Float32Array([.7]),sampleRate:24000});
  assert.ok((await q).pcm);
});
