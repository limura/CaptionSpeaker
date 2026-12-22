import { mountChibiOptions } from './chibi/src/options-panel.mjs';
import { send } from './chibiManagementTransport.mjs';

const safariPlayback = chrome.runtime.getManifest?.().background?.page === 'chibiSafariBackground.html';
mountChibiOptions({
  storage: (globalThis.browser ?? chrome).storage.sync,
  send,
  supportsPlayback: safariPlayback || Boolean(chrome.offscreen && chrome.runtime.getContexts),
});

import { mountLexibitOptions } from './chibi/src/lexibit-options.mjs';
if (safariPlayback || Boolean(chrome.offscreen && chrome.runtime.getContexts)) mountLexibitOptions();
