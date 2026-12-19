import { mountChibiOptions } from './chibi/src/options-panel.mjs';
import { send } from './chibiManagementTransport.mjs';

mountChibiOptions({ storage: chrome.storage.sync, send });
