// 設定画面やモデル管理画面での試聴は、その画面のタップを利用して音声を再生する。
import './chibiSafariPlayback.js';

let sequence = 0;
let current;
let status = { state:'idle' };
const player = globalThis.CaptionSafariPlayback;

export async function send(action, fields = {}) {
  if (action === 'speak') {
    const id = ++sequence;
    current = {id,modelId:fields.modelId};
    status = {state:'synthesizing'};
    // ユーザーの操作中に Safari の音声制限を解除する。
    player.handle({action:'unlock'});
    player.handle({action:'speak',id,...fields,interrupt:true}, message => {
      if (current?.id !== message.id) return;
      status = {state: message.state === 'finished' ? 'ended' : message.state, ...(message.error && {error:message.error})};
    });
  } else if (action === 'stop' || action === 'unload' && current?.modelId === fields.modelId) {
    current = undefined;
    player.handle({action:'stop'});
    status = {state:'stopped'};
  } else if (action === 'pause' || action === 'resume') {
    player.handle({action});
  }
  return status;
}
