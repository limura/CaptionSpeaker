import { Playback } from './chibi/src/playback.mjs';
import { resolveVoice } from './chibi/src/resolve-voice.mjs';

const playback = new Playback();
let active;
const waiting = [];
let owner;
let paused = false;
let preview = false;

function notify(job, state, error) {
  chrome.runtime.sendMessage({
    type: 'CaptionChibiState', owner: job.owner, id: job.id, state, error,
  }).catch(() => {});
}

function discard() {
  if (active) notify(active, 'finished');
  for (const job of waiting) notify(job, 'finished');
  active = undefined;
  waiting.length = 0;
  playback.handle({ type: 'stop' });
}

function finish(job, error) {
  if (active !== job) return;
  active = undefined;
  notify(job, error ? 'error' : 'finished', error);
  advance();
}

async function start(job) {
  try {
    const voice = await resolveVoice(job.voiceId);
    if (active !== job) return;
    await playback.handle({
      type: 'speak',
      ...voice,
      text: job.text,
      rate: job.rate,
      volume: job.volume,
      stream: job.whole,
      onBoundary: () => {
        if (active !== job || job.started) return;
        job.started = true;
        notify(job, 'playing');
      },
      onEnd: () => finish(job),
      onError: error => finish(job, error),
    });
    if (active === job && paused) await playback.handle({ type: 'pause' });
  } catch (error) {
    finish(job, error.message);
  }
}

function advance() {
  if (active || paused || !waiting.length) return;
  const job = waiting.shift();
  active = job;
  start(job);
}

async function handle(request) {
  const { action } = request;
  if (action === 'tabClosed') {
    if (owner?.tabId === request.tabId) {
      discard();
      owner = undefined;
      paused = false;
    }
    return;
  }
  if (request.type === 'CaptionChibiPreview') {
    if (action === 'speak') {
      discard();
      owner = undefined;
      paused = false;
      preview = true;
    } else if (action !== 'unload' && !preview) {
      return { state: 'idle' };
    }
    if (action === 'unload' && active?.voiceId?.startsWith(`${request.modelId}:`)) discard();
    return playback.handle({ ...request, type: action });
  }
  if (action === 'speak') {
    const switchingOwner = preview || owner?.key !== request.owner.key;
    if (switchingOwner || request.interrupt || request.whole) {
      discard();
      if (switchingOwner) paused = false;
    }
    owner = request.owner;
    preview = false;
    waiting.push(request);
    advance();
    return;
  }
  if (owner?.key !== request.owner.key) return;
  if (action === 'stop') {
    discard();
    paused = false;
    owner = undefined;
  } else if (action === 'pause') {
    paused = true;
    await playback.handle({ type: 'pause' });
    if (active?.started) notify(active, 'paused');
  } else if (action === 'resume') {
    paused = false;
    await playback.handle({ type: 'resume' });
    if (active?.started) notify(active, 'playing');
    advance();
  }
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (request.target !== 'captionOffscreen') return;
  handle(request).then(result => respond(result ?? { ok: true }), error => respond({ error: error.message }));
  return true;
});
