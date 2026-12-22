const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

async function setup(initial, {failOptions=false, failWrite=false}={}) {
  let state = initial, opened = 0;
  const writes = [], icons = [], tabs = [];
  const toggle = { checked: false, disabled: true };
  const settings = {};
  const error = {};
  const ids = { Enabled: toggle, OpenOptions: settings, Error: error };
  const listeners = [];
  const chrome = {
    storage: {
      sync: {
        get: async () => ({ isEnabled: state }),
        set: async obj => {
          if (failWrite) throw new Error('storage');
          const oldValue = state;
          state = obj.isEnabled;
          writes.push(state);
          listeners.forEach(fn => fn({isEnabled:{oldValue,newValue:state}}, "sync"));
        }
      },
      onChanged: { addListener: fn => listeners.push(fn) }
    },
    i18n: { getMessage: key => key },
    action: { setIcon: async icon => icons.push(icon.path["19"]) },
    runtime: { openOptionsPage: async () => { if(failOptions) throw new Error("unsupported"); opened++; }, getURL: x => "safari-web-extension://test/"+x },
    tabs: { create: async options => tabs.push(options.url) },
  };
  const context = { chrome, document: {
    querySelectorAll: () => [],
    getElementById: id => ids[id],
  }, console };
  const source = fs.readFileSync(path.join(__dirname,"../CaptionSpeaker/safariPopup.js"),"utf8");
  await vm.runInNewContext(source,context);
  return {toggle, settings, error, writes, icons, tabs, externalChange(value) { state=value; listeners.forEach(fn => fn({isEnabled:{newValue:value}},"sync")); }, get opened(){return opened;}};
}

test("Safariメニューは現在の設定を表示し、未設定はONとする", async()=>{
  const defaults=await setup(undefined);
  assert.equal(defaults.toggle.checked,true);
  assert.equal(defaults.toggle.disabled,false);
  const off=await setup(false);
  assert.equal(off.toggle.checked,false);
});
test("Safariメニューは読み上げのON/OFFを同期設定とアイコンへ反映する", async()=>{
  const h=await setup(true);
  h.toggle.checked=false;
  await h.toggle.onchange();
  h.toggle.checked=true;
  await h.toggle.onchange();
  assert.deepEqual(h.writes,[false,true]);
  assert.deepEqual(h.icons,["icon/IconDark19.png","icon/Icon19.png"]);
  h.externalChange(false);
  assert.equal(h.toggle.checked,false);
});
test("Safariメニューから設定画面を開ける", async()=>{
  const h=await setup();
  await h.settings.onclick();
  assert.equal(h.opened,1);
});

test("設定APIが失敗しても設定タブを開く", async()=>{
  const h=await setup(true,{failOptions:true});
  await h.settings.onclick();
  assert.deepEqual(h.tabs,["safari-web-extension://test/options.html"]);
});
test("保存失敗時は表示を元の設定へ戻す", async()=>{
  const h=await setup(true,{failWrite:true});
  h.toggle.checked=false;
  await h.toggle.onchange();
  assert.equal(h.toggle.checked,true);
  assert.equal(h.toggle.disabled,false);
  assert.equal(h.error.textContent,"SafariPopupError");
});
