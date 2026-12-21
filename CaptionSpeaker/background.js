function AssignPageActionIcon(tabId, isEnabled){
  if(isEnabled || typeof isEnabled == "undefined"){
    chrome.action.setIcon({path: {"19": "icon/Icon19.png", "24": "icon/Icon24.png", "32": "icon/Icon32.png"}});
  }else{
    chrome.action.setIcon({path: {"19": "icon/IconDark19.png", "24": "icon/IconDark24.png", "32": "icon/IconDark32.png"}});
  }
}

function EnableSpeechSetting(tabId){
  AssignPageActionIcon(tabId, true);
  chrome.storage.sync.set({"isEnabled": true}, ()=>{chrome.tabs.sendMessage(tabId, {"type": "LoadBooleanSettings"});});
}
function DisableSpeechSetting(tabId){
  AssignPageActionIcon(tabId, false);
  chrome.storage.sync.set({"isEnabled": false}, ()=>{chrome.tabs.sendMessage(tabId, {"type": "LoadBooleanSettings"});});
}

chrome.action.onClicked.addListener((tab)=>{
  chrome.storage.sync.get(["isEnabled"], (result)=>{
    let isEnabled = result.isEnabled;
    if(isEnabled){
      DisableSpeechSetting(tab.id);
    }else{
      EnableSpeechSetting(tab.id);
    }
  });
});

function updateActionButtonIcon(tabId){
  chrome.storage.sync.get(["isEnabled"], (result)=>{
    AssignPageActionIcon(tabId, result.isEnabled);
  });
}

chrome.tabs.onActivated.addListener((info)=>{
  updateActionButtonIcon(info.tabId);
});

function RunInCurrentTab(func){
  if(!func){
    return;
  }
  chrome.tabs.query({
    currentWindow: true,
    active: true
  }, function(tabArray){
    if(tabArray.length > 0){
      func(tabArray[0]);
    }
  });
}

function SettingsUpdated(){
  RunInCurrentTab(function(tab){
    chrome.tabs.sendMessage(tab.id, {"type": "SettingsUpdated"});
  });
}

let safariAudioModule;
let chibiOpening;
let chibiCommands = Promise.resolve();
function queueChibiCommand(request) {
  const result = chibiCommands.then(() => sendToChibi(request));
  chibiCommands = result.catch(() => {});
  return result;
}
async function sendToChibi(request) {
  const path = 'chibiOffscreen.html';
  if (!chibiOpening && request.action === 'speak') {
    chibiOpening = (async () => {
      if (!(await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length) {
        await chrome.offscreen.createDocument({
          url: path,
          reasons: ['AUDIO_PLAYBACK', 'WORKERS'],
          justification: 'ローカルで合成した字幕音声を再生します。',
        });
      }
    })().finally(() => { chibiOpening = undefined; });
  }
  if (chibiOpening) {
    await chibiOpening;
  } else if (!(await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length) {
    return { state: 'idle' };
  }
  return chrome.runtime.sendMessage({ ...request, target: 'captionOffscreen' });
}

chrome.tabs.onRemoved?.addListener(tabId => {
  if (chrome.offscreen) queueChibiCommand({ action: 'tabClosed', tabId }).catch(() => {});
  else safariAudioModule?.then(module => module.safariAudioTabClosed(tabId)).catch(() => {});
});

chrome.runtime.onMessage.addListener(
  function(request, sender, sendResponse){
    if (request.target === 'captionOffscreen' || request.type === 'CaptionSafariSuperseded') return;
    if (request.type === 'CaptionSafariAudio') {
      // 非永続の背景ページが再作成された時も、リスナー登録は同期的に行う。
      if (chrome.runtime.getManifest?.().background?.page !== 'chibiSafariBackground.html') return;
      safariAudioModule ??= import('./chibiSafariBackground.mjs').catch(error => {
        safariAudioModule = undefined;
        throw error;
      });
      safariAudioModule.then(module => module.handleSafariAudio(request, sender))
        .then(sendResponse, error => sendResponse({error:error.message}));
      return true;
    }
    switch(request.type){
    case "CaptionChibiRequest": {
      if (!sender.tab?.id || !IsCaptionSender(sender.url)) return;
      const { id: tabId } = sender.tab;
      const { frameId, documentId } = sender;
      const owner = { tabId, frameId, documentId, key: `${tabId}:${frameId}:${documentId ?? ''}` };
      queueChibiCommand({ ...request, owner }).then(sendResponse, error => sendResponse({ error: error.message }));
      return true;
    }
    case "CaptionChibiPreview":
      if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
      sendToChibi(request).then(sendResponse, error => sendResponse({ error: error.message }));
      return true;
    case "CaptionChibiState": {
      if (sender.url !== chrome.runtime.getURL('chibiOffscreen.html')) return;
      const { tabId, frameId, documentId } = request.owner;
      chrome.tabs.sendMessage(tabId, request, documentId ? { documentId } : { frameId }).catch(() => {});
      break;
    }
    case "SettingsUpdated":
      SettingsUpdated();
      break;
    default:
      break;
    }
    sendResponse();
    return true;
  }
);

function IsCaptionSender(url) {
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) &&
      (parsed.hostname === 'youtube.com' || parsed.hostname.endsWith('.youtube.com'));
  } catch {
    return false;
  }
}

chrome.commands?.onCommand?.addListener(function(command) {
  switch(command){
  case "enableEvent":
    chrome.tabs.query({"active": true}, (tabs) => {
      for(const i in tabs){
        EnableSpeechSetting(tabs[i].id);
      }
    });
    break;
  case "disableEvent":
    chrome.tabs.query({"active": true}, (tabs) => {
      for(const i in tabs){
        DisableSpeechSetting(tabs[i].id);
      }
    });
    break;
  }
});

// Version 1.* の頃のデータが Version 2.* で manifest v3 に変わったことで読み込めなくなっている場合があるのでそういう感じの物を検知したり、クリーンインストールした時とかには設定ページを強制的に開くようにします。
// rate が「未設定」「文字列でない」「0以下」「10超」のいずれかなら、不正/未初期化とみなして設定ページを開きます。
function shouldOpenOptionsForLegacyData(data){
  return !("rate" in data) || typeof(data["rate"]) != "string" || Number(data["rate"]) <= 0 || Number(data["rate"]) > 10;
}
function openOptionsForLegacyData(){
  chrome.storage.sync.get(["rate"], (data)=>{
    if(shouldOpenOptionsForLegacyData(data)){
      chrome.runtime.openOptionsPage();
    }
  });
}
// Safari の非永続ページが合成要求で再起動するたびに試聴中の設定画面を開き直さない。
if (chrome.runtime.getManifest?.().background?.page === 'chibiSafariBackground.html') {
  chrome.runtime.onInstalled?.addListener(openOptionsForLegacyData);
} else {
  openOptionsForLegacyData();
}

function isTimedTextRequest(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      ['www.youtube.com','m.youtube.com'].includes(u.hostname) && u.pathname === '/api/timedtext';
  } catch { return false; }
}

// そのタブから読み込まれたURLをcontent scriptに通知します。
chrome.webRequest.onCompleted.addListener(
  function (details) {
    const { tabId, url, statusCode } = details;
    if (statusCode != 200) { return; }

    // tabId -1 は拡張機能や非タブのリクエストなので除外
    if (tabId >= 0) {
      if (!isTimedTextRequest(url)) return;
      chrome.tabs.sendMessage(tabId, {
        type: "url_accessed",
        url: url
      });
    }
  },
  {
    urls: ["https://www.youtube.com/api/timedtext*", "https://m.youtube.com/api/timedtext*"]
  }
);
