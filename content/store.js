/* 存储适配层：扩展环境用 chrome.storage.local，demo/普通网页环境退回 localStorage。 */
(function () {
  'use strict';

  const isExt = (typeof chrome !== 'undefined') && !!(chrome.storage && chrome.storage.local);
  const PREFIX = 'gct.';

  async function get(key, dflt) {
    if (isExt) {
      return new Promise(resolve => {
        chrome.storage.local.get([PREFIX + key], r => {
          const v = r[PREFIX + key];
          resolve(v === undefined ? dflt : v);
        });
      });
    }
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw == null ? dflt : JSON.parse(raw);
    } catch (e) { return dflt; }
  }

  async function set(key, val) {
    if (isExt) {
      return new Promise(resolve => {
        chrome.storage.local.set({ [PREFIX + key]: val }, resolve);
      });
    }
    try { localStorage.setItem(PREFIX + key, JSON.stringify(val)); } catch (e) { /* ignore */ }
    return Promise.resolve();
  }

  /* 往数组头部塞一条，去重 + 截断 */
  async function unshiftCap(key, item, cap, sameFn) {
    const arr = await get(key, []);
    const list = Array.isArray(arr) ? arr : [];
    const same = sameFn || ((a, b) => JSON.stringify(a) === JSON.stringify(b));
    const filtered = list.filter(x => !same(x, item));
    filtered.unshift(item);
    if (filtered.length > cap) filtered.length = cap;
    await set(key, filtered);
    return filtered;
  }

  /* 监听变化（demo 环境下为 no-op） */
  function onChanged(cb) {
    if (isExt && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        const out = {};
        for (const k of Object.keys(changes)) {
          if (k.startsWith(PREFIX)) out[k.slice(PREFIX.length)] = changes[k].newValue;
        }
        if (Object.keys(out).length) cb(out);
      });
    }
  }

  window.GCTStore = { isExt, get, set, unshiftCap, onChanged };
})();
