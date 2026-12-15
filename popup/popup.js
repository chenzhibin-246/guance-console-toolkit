/* popup 设置页逻辑 */
(function () {
  'use strict';
  const Store = window.GCTStore;
  const KEYS = ['panelEnabled', 'timingEnabled', 'autoHistory', 'aiBase', 'aiModel', 'aiKey', 'pricePerGB'];
  const DEFAULTS = {
    panelEnabled: true,
    timingEnabled: true,
    autoHistory: true,
    aiBase: 'https://api.deepseek.com/v1',
    aiModel: 'deepseek-v4-pro',
    aiKey: '',
    pricePerGB: 0
  };

  async function load() {
    const s = Object.assign({}, DEFAULTS, await Store.get('settings', {}));
    for (const k of KEYS) {
      const n = document.getElementById(k);
      if (!n) continue;
      if (n.type === 'checkbox') n.checked = !!s[k];
      else n.value = s[k];
    }
  }

  async function save() {
    const s = {};
    for (const k of KEYS) {
      const n = document.getElementById(k);
      if (!n) continue;
      if (n.type === 'checkbox') s[k] = n.checked;
      else if (n.type === 'number') s[k] = parseFloat(n.value) || 0;
      else s[k] = n.value.trim();
    }
    await Store.set('settings', s);
    document.getElementById('msg').textContent = '已保存，页面内设置实时生效。';
    setTimeout(() => { document.getElementById('msg').textContent = ''; }, 1500);
  }

  document.getElementById('save').addEventListener('click', save);
  load();

  /* API Key 小眼睛：切换明文/密文，方便粘贴后核对 */
  const EYE_OPEN = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-7 0-11-7-11-7a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 5c7 0 11 7 11 7a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
  const eye = document.getElementById('eyeKey');
  const keyInp = document.getElementById('aiKey');
  if (eye && keyInp) {
    eye.innerHTML = EYE_OPEN;
    eye.addEventListener('click', (e) => {
      e.preventDefault();
      const show = keyInp.type === 'password';
      keyInp.type = show ? 'text' : 'password';
      eye.innerHTML = show ? EYE_OFF : EYE_OPEN;
      eye.title = show ? '隐藏 API Key' : '显示 API Key';
      eye.setAttribute('aria-pressed', show ? 'true' : 'false');
    });
  }
})();
