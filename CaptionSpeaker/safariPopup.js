// Safari ではツールバーのメニューから既存の同期設定を直接読み書きする。
// コンテンツスクリプトの storage.onChanged が全フレームに反映する。
(async () => {
  const api = globalThis.browser ?? chrome;
  const toggle = document.getElementById("Enabled");
  const settings = document.getElementById("OpenOptions");
  const error = document.getElementById("Error");
  const message = key => chrome.i18n.getMessage(key);
  document.querySelectorAll("[data-i18n]").forEach(element => {
    element.textContent = message(element.getAttribute("data-i18n"));
  });
  const update = value => { toggle.checked = value !== false; };
  const showError = () => { error.textContent = message("SafariPopupError"); };
  settings.onclick = async () => {
    error.textContent = "";
    try { await api.runtime.openOptionsPage(); }
    catch {
      // options_ui の表示が非対応な場合も設定タブを開く。
      try { await api.tabs.create({url: api.runtime.getURL("options.html")}); }
      catch { showError(); }
    }
  };
  try {
    update((await api.storage.sync.get(["isEnabled"])).isEnabled);
    toggle.disabled = false;
  } catch {
    showError();
  }
  api.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === "sync" && changes.isEnabled) update(changes.isEnabled.newValue);
  });
  toggle.onchange = async () => {
    toggle.disabled = true;
    error.textContent = "";
    const enabled = toggle.checked;
    try {
      await api.storage.sync.set({isEnabled: enabled});
      // Safari のツールバーアイコンは従来の明色/暗色を維持する。
      const stem = enabled ? "Icon" : "IconDark";
      try {
        await api.action.setIcon({path: Object.fromEntries([19,24,32].map(size => [size, `icon/${stem}${size}.png`]))});
      } catch { /* アイコン更新が未対応でも同期設定は保存済み */ }
    } catch {
      showError();
      try { update((await api.storage.sync.get(["isEnabled"])).isEnabled); }
      catch { update(!enabled); }
    } finally {
      toggle.disabled = false;
    }
  };
})();
