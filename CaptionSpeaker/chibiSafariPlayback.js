// Safari では offscreen document を使わず、拡張のバックグラウンドで合成し
// 動画を表示しているフレームで再生する。Web ページにモデルや字幕を渡さない。
globalThis.CaptionSafariPlayback = (() => {
  const session = crypto.randomUUID();
  let sequence = 0;
  const preview = globalThis.location?.protocol === 'safari-web-extension:';
  const send = (action, fields = {}) => (globalThis.browser ?? chrome).runtime.sendMessage({
    type: 'CaptionSafariAudio', session, sequence: ++sequence, preview, action, ...fields,
  });
  const waiting = [];
  let active, paused = false, enabled = false;
  let audio, ready = false, preparing, button, finishSource, resumeSource, wakePause;

  function wave(bytes, sampleRate, volume = 1) {
    // iPhone では audio.volume が効かないことがあるため、音量は合成済みPCMに適用。
    // サンプルレートとピッチは変えず、速度・ピッチ補正はSafariのaudioに任せる。
    if (volume !== 1) {
      const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i < bytes.length; i += 2) {
        pcm.setInt16(i, Math.round(pcm.getInt16(i, true) * volume), true);
      }
    }
    const h = new DataView(new ArrayBuffer(44));
    h.setUint32(0, 0x52494646);
    h.setUint32(4, 36 + bytes.byteLength, true);
    h.setUint32(8, 0x57415645);
    h.setUint32(12, 0x666d7420);
    h.setUint32(16, 16, true);
    h.setUint16(20, 1, true);
    h.setUint16(22, 1, true);
    h.setUint32(24, sampleRate, true);
    h.setUint32(28, sampleRate * 2, true);
    h.setUint16(32, 2, true);
    h.setUint16(34, 16, true);
    h.setUint32(36, 0x64617461);
    h.setUint32(40, bytes.byteLength, true);
    return new Blob([h, bytes], { type: 'audio/wav' });
  }

  function notify(job, state, error) { job.notify({ id: job.id, state, error }); }

  function hideButton() { button?.remove(); button = undefined; }

  function showButton() {
    if (button || !waiting.length && !active) return;
    button = document.createElement('button');
    button.type = 'button';
    button.textContent = chrome.i18n.getMessage('ChibiSafariEnableAudio');
    button.style.cssText = 'position:fixed;bottom:1rem;right:1rem;z-index:2147483647;background:#242424;color:white;padding:1em;border:1px solid white;border-radius:8px;font-size:16px';
    button.addEventListener('click', gesture);
    document.body?.appendChild(button);
  }

  // iOS/macOS の自動再生制限に備え、実際のタップの中で同じ audio 要素と
  // audio を起動する。音声が生成されるまで無音で、ページにはファイルを残さない。
  function prepare() {
    if (preparing) return preparing;
    if (ready) return Promise.resolve();
    if (!audio) {
      audio = new Audio();
      audio.preservesPitch = true;
      audio.volume = 1;
    }
    audio.defaultPlaybackRate = audio.playbackRate = 1;
    const url = URL.createObjectURL(wave(new Uint8Array(480), 24000));
    audio.src = url;
    // await の前、ユーザー操作中にそのaudio要素を再生する。
    preparing = audio.play().then(() => {
      ready = true;
      hideButton();
    }).catch(() => {
      ready = false;
      showButton();
    }).finally(() => {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      preparing = undefined;
      if (ready) advance();
    });
    return preparing;
  }

  function gesture(event) {
    if (!event.isTrusted || !enabled && !active && !waiting.length || ready) return;
    // 一時停止・別アプリから復帰したときは、合成済みの音声を消さずに解除する。
    if (active && resumeSource) {
      if (!paused) resumeSource();
      return;
    }
    return prepare();
  }
  document.addEventListener('click', gesture, true);
  document.addEventListener('pointerup', gesture, true);
  document.addEventListener('keydown', gesture, true);
  chrome.storage.sync.get(['speechEngine', 'isEnabled'], data => {
    enabled = data.speechEngine === 'chibi' && data.isEnabled !== false;
  });
  chrome.storage.onChanged.addListener(changes => {
    if ('speechEngine' in changes || 'isEnabled' in changes) {
      chrome.storage.sync.get(['speechEngine', 'isEnabled'], data => {
        enabled = data.speechEngine === 'chibi' && data.isEnabled !== false;
      });
    }
  });

  function discard(notifyBackground = true) {
    const old = active;
    active = undefined;
    wakePause?.();
    finishSource?.();
    if (old) notify(old, 'finished');
    for (const job of waiting.splice(0)) notify(job, 'finished');
    hideButton();
    if (notifyBackground && old) send('stop').catch(() => {});
  }

  function finish(job, error) {
    if (active !== job) return;
    active = undefined;
    notify(job, error ? 'error' : 'finished', error);
    advance();
  }

  async function play(job, result) {
    if (typeof result.pcm !== 'string' || result.pcm.length > 8 * 1024 * 1024 ||
        result.sampleRate !== 24000) throw new Error('Invalid PCM');
    const bytes = Uint8Array.from(atob(result.pcm), c => c.charCodeAt(0));
    if (!bytes.length || bytes.length % 2) throw new Error('Invalid PCM');
    while (paused && active === job) {
      await new Promise(resolve => { wakePause = resolve; });
      wakePause = undefined;
    }
    if (active !== job) return;
    const volume = Number(job.volume ?? 1);
    const multiplier = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
    const url = URL.createObjectURL(wave(bytes, result.sampleRate, multiplier));
    const rate = Number(job.rate ?? 1);
    const speed = Number.isFinite(rate) && rate > 0 ? Math.min(10, rate) : 1;
    audio.src = url;
    audio.defaultPlaybackRate = speed;
    audio.playbackRate = speed;
    await new Promise((resolve, reject) => {
      const finishPlayback = error => {
        if (finishSource !== finishPlayback) return;
        finishSource = resumeSource = undefined;
        audio.onplaying = audio.onended = audio.onerror = null;
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        URL.revokeObjectURL(url);
        if (error) reject(error); else resolve();
      };
      finishSource = finishPlayback;
      resumeSource = () => {
        audio.play().catch(error => {
          if (active !== job || paused && error.name === 'AbortError') return;
          if (error.name === 'NotAllowedError') {
            // 同じ要素/音源を残してユーザーのタップから再試行する。
            ready = false;
            showButton();
            return;
          }
          finishPlayback(error);
        });
      };
      audio.onplaying = () => {
        if (paused || active !== job) return;
        ready = true;
        hideButton();
        if (!job.started || job.wasPaused) {
          job.started = true;
          job.wasPaused = false;
          notify(job, 'playing');
        }
      };
      audio.onended = () => finishPlayback();
      audio.onerror = () => finishPlayback(new Error(audio.error?.message || 'Audio playback failed'));
      // 自動再生が拒否された場合は同じaudio要素を次のタップで再試行する。
      resumeSource();
    });
  }

  async function run(job) {
    try {
      let chunks = [job.text];
      if (job.whole || job.text.length > 120) {
        const plan = await send('plan', { text: job.text });
        if (plan?.error) throw new Error(plan.error);
        chunks = plan.chunks;
      }
      for (const text of chunks) {
        if (active !== job) return;
        const result = await send('synthesize', { text, voiceId: job.voiceId, modelId: job.modelId, voice: job.voice });
        if (active !== job) return;
        if (result?.error) throw new Error(result.error);
        await play(job, result);
      }
      finish(job);
    } catch (error) {
      finish(job, error.message);
    }
  }

  function advance() {
    if (active || paused || !waiting.length) return;
    if (!ready) { showButton(); return; }
    active = waiting.shift();
    run(active);
  }

  function handle(request, notifyState) {
    if (request.action === 'unlock') return prepare();
    if (request.action === 'speak') {
      if (request.interrupt || request.whole) discard();
      waiting.push({ ...request, notify: notifyState });
      advance();
    } else if (request.action === 'stop') {
      discard();
      paused = false;
    } else if (request.action === 'pause') {
      paused = true;
      audio?.pause();
      if (active?.started) { active.wasPaused = true; notify(active, 'paused'); }
    } else if (request.action === 'resume') {
      paused = false;
      wakePause?.();
      if (active && resumeSource) {
        resumeSource();
      }
      advance();
    }
  }

  chrome.runtime.onMessage.addListener(message => {
    if (message.type === 'CaptionSafariSuperseded' && message.session === session) {
      discard(false);
      paused = false;
    }
  });

  return { handle };
})();
