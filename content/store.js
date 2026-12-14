/* 存储适配层：扩展环境用 chrome.storage.local；
   扩展上下文失效（重载扩展但页面未刷新）或 demo 环境时退回 localStorage，并通知面板提示用户刷新。 */
(function () {
  'use strict';

  const PREFIX = 'gct.';
  const listeners = [];
  let invalidated = false;

  function hasExt() {
    try {
      return (typeof chrome !== 'undefined') && !!(chrome.runtime && chrome.runtime.id &&
        chrome.storage && chrome.storage.local);
    } catch (e) { return false; }
  }

  function isInvalidatedError(e) {
    const m = String((e && e.message) || e || '');
    return /Extension context invalidated|message port closed|Receiving end does not exist|Cannot read propert/i.test(m);
  }

  function markInvalidated(e) {
    if (invalidated) return;
    invalidated = true;
    for (const cb of listeners) {
      try { cb(e); } catch (err) { /* ignore */ }
    }
  }

  let isExt = hasExt();

  function lsGet(key, dflt) {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw == null ? dflt : JSON.parse(raw);
    } catch (e) { return dflt; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(val)); } catch (e) { /* ignore */ }
  }

  async function get(key, dflt) {
    if (isExt && !invalidated) {
      try {
        return await new Promise((resolve, reject) => {
          chrome.storage.local.get([PREFIX + key], r => {
            const err = chrome.runtime && chrome.runtime.lastError;
            if (err) { reject(new Error(err.message || String(err))); return; }
            const v = r && r[PREFIX + key];
            resolve(v === undefined ? dflt : v);
          });
        });
      } catch (e) {
        if (isInvalidatedError(e)) markInvalidated(e);
        return lsGet(key, dflt);
      }
    }
    return lsGet(key, dflt);
  }

  async function set(key, val) {
    if (isExt && !invalidated) {
      try {
        await new Promise((resolve, reject) => {
          chrome.storage.local.set({ [PREFIX + key]: val }, () => {
            const err = chrome.runtime && chrome.runtime.lastError;
            if (err) { reject(new Error(err.message || String(err))); return; }
            resolve();
          });
        });
        return;
      } catch (e) {
        if (isInvalidatedError(e)) markInvalidated(e);
        lsSet(key, val);
        return;
      }
    }
    lsSet(key, val);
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

  /* 监听变化（demo / 失效环境下为 no-op） */
  function onChanged(cb) {
    if (!isExt || invalidated) return;
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        const out = {};
        for (const k of Object.keys(changes)) {
          if (k.startsWith(PREFIX)) out[k.slice(PREFIX.length)] = changes[k].newValue;
        }
        if (Object.keys(out).length) cb(out);
      });
    } catch (e) { /* ignore */ }
  }

  /* 上下文失效回调：面板用它提示「请刷新页面」 */
  function onInvalidated(cb) {
    if (invalidated) { try { cb(); } catch (e) { /* ignore */ } return; }
    listeners.push(cb);
  }

  window.GCTStore = {
    isExt, get, set, unshiftCap, onChanged, onInvalidated,
    isInvalidated: () => invalidated,
    contextAlive: hasExt
  };
})();
