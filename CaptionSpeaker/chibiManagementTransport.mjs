export function send(action, fields) {
  return chrome.runtime.sendMessage({ type: 'CaptionChibiPreview', action, ...fields });
}
