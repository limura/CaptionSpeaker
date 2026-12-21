
// Safari の拡張メッセージは JSON として扱える小さな PCM16 にする。
// 生成した音声は通信や IndexedDB に保存せず、生成要求元のフレームにだけ返す。
export function pcm16Base64(audio) {
  if (!audio?.length || audio.length > 3_000_000) throw new Error('Invalid PCM duration');
  const bytes = new Uint8Array(audio.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < audio.length; i++) {
    const value = audio[i];
    if (!Number.isFinite(value)) throw new Error('Invalid PCM');
    view.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, value)) * 32767), true);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x4000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  }
  return btoa(binary);
}

function isYouTube(sender) {
  if (!(sender.tab?.id >= 0)) return false;
  try {
    const u = new URL(sender.url);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      (u.hostname === 'www.youtube.com' || u.hostname === 'm.youtube.com');
  } catch { return false; }
}

export function createSafariSynthesisHost({ resolveVoice, resolvePreview, isPreview, synthesize, cancel, supersede }) {
  let owner, token;
  function stop() {
    token = undefined;
    cancel();
  }
  async function handle(request, sender) {
    const preview = Boolean(request.preview);
    if (preview ? !isPreview(sender) : !isYouTube(sender)) throw new Error('Invalid sender');
    if (typeof request.session !== 'string' || !request.session || request.session.length > 128 ||
        !Number.isSafeInteger(request.sequence) || request.sequence <= 0) throw new Error('Invalid request');
    const key = `${sender.tab?.id ?? 'preview'}:${sender.frameId ?? 0}:${sender.url?.split('#')[0]}:${request.session}`;
    if (request.action === 'stop') {
      if (owner?.key === key && request.sequence > owner.sequence) {
        owner.sequence = request.sequence;
        stop();
      }
      return {ok:true};
    }
    if (request.action === 'plan') {
      if (typeof request.text !== 'string' || request.text.length > 1_000_000) throw new Error('Invalid text');
      const { splitText } = await import('./chibi/src/text-chunks.mjs');
      return { chunks: [...splitText(request.text)].map(c => c.text) };
    }
    if (request.action !== 'synthesize' || typeof request.text !== 'string' ||
        !request.text.trim() || request.text.length > 120) throw new Error('Invalid synthesis request');
    if (owner?.key === key && request.sequence <= owner.sequence) throw new Error('Cancelled');
    if (owner?.key !== key) {
      if (owner) supersede(owner.sender, owner.session);
      stop();
    } else if (token) stop();
    owner = { key, sender, session: request.session, sequence: request.sequence };
    const current = token = {};
    try {
      const voice = preview ? await resolvePreview(request) : await resolveVoice(request.voiceId);
      if (token !== current) throw new Error('Cancelled');
      const result = await synthesize({ ...voice, text: request.text });
      if (token !== current) throw new Error('Cancelled');
      if (result.sampleRate !== 24000) throw new Error('Invalid sample rate');
      return { sampleRate: result.sampleRate, pcm: pcm16Base64(result.audio) };
    } finally {
      if (token === current) token = undefined;
    }
  }
  function tabClosed(tabId) {
    if (owner?.sender.tab?.id === tabId) {
      stop();
      owner = undefined;
    }
  }
  return {handle, tabClosed};
}

function createWorkerClient() {
  let worker, pending, sequence = 0;
  function cancel() {
    if (!pending) return;
    const job = pending;
    pending = undefined;
    clearTimeout(job.timer);
    worker?.terminate();
    worker = undefined;
    job.reject(new Error('Cancelled'));
  }
  function synthesize(fields) {
    if (pending) cancel();
    if (!worker) {
      worker = new Worker(new URL('./chibi/src/synthesis-worker.mjs', import.meta.url), {type:'module'});
      worker.onmessage = ({data}) => {
        if (!pending || data.id !== pending.id) return;
        const job = pending;
        pending = undefined;
        clearTimeout(job.timer);
        if (data.error) job.reject(new Error(data.error)); else job.resolve(data);
      };
      worker.onerror = event => {
        const job = pending;
        pending = undefined;
        worker?.terminate();
        worker = undefined;
        if (job) {
          clearTimeout(job.timer);
          job.reject(new Error(event.message || 'Synthesis worker failed'));
        }
      };
    }
    const id = ++sequence;
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => {
        const job = pending;
        pending = undefined;
        worker?.terminate();
        worker = undefined;
        job?.reject(new Error('Synthesis timed out'));
      }, 30_000);
      pending = {id,resolve,reject,timer};
      try { worker.postMessage({id,...fields}); } catch(error) {
        clearTimeout(timer); pending = undefined; reject(error);
      }
    });
  }
  return {synthesize,cancel};
}

async function resolvePreview({modelId,voice}) {
  if (!modelId && (voice === 'mio' || voice === 'yamato')) return {voice};
  if (!/^[0-9a-f]{64}$/.test(modelId ?? '') || !Number.isSafeInteger(voice) || voice < 0) throw new Error('Invalid voice');
  const { getModel } = await import('./chibi/src/model-store.mjs');
  const model = await getModel(modelId);
  if (!model?.voices[voice]) throw new Error(chrome.i18n.getMessage('ChibiVoiceMissing'));
  return {modelId,voice};
}

let host;
function getHost() {
  if (host) return host;
  const api = globalThis.browser ?? chrome;
  const client = createWorkerClient();
  const isPreview = sender => ['options.html','chibi/index.html'].some(path =>
    sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL(path));
  host = createSafariSynthesisHost({
    resolveVoice: async id => (await import('./chibi/src/resolve-voice.mjs')).resolveVoice(id),
    resolvePreview, isPreview, ...client,
    supersede: (sender, session) => {
      const message = { type:'CaptionSafariSuperseded', session };
      if (isPreview(sender)) api.runtime.sendMessage(message).catch(()=>{});
      else if (sender.tab?.id >= 0) api.tabs.sendMessage(sender.tab.id, message, {frameId:sender.frameId ?? 0}).catch(()=>{});
    },
  });
  return host;
}

export function handleSafariAudio(request, sender) {
  return getHost().handle(request, sender);
}
export function safariAudioTabClosed(tabId) {
  host?.tabClosed(tabId);
}
