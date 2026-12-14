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
    aiModel: 'deepseek-chat',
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
})();
