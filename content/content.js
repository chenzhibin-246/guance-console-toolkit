/* 内容脚本入口：探测观测云控制台的查询编辑器，挂载工作台，并提供读取/回填能力。
   观测云「指标分析」等页面的 DQL 编辑器是 <div role="textbox">（CodeMirror 风格），
   不是 textarea，所以这里优先找可编辑富文本容器，并把插件自己的面板排除在外。 */
(function () {
  'use strict';
  if (window.__GCT_CONTENT__) return;
  window.__GCT_CONTENT__ = true;

  /* demo 模式：demo.html 会设置 window.GCT_DEMO = { target: '#fake-dql' } */
  const demo = window.GCT_DEMO || null;

  /* 优先：富文本查询编辑器（观测云真实编辑器会命中前几条） */
  const EDITOR_SELECTORS = [
    '.cm-content[contenteditable="true"]',
    '[contenteditable="true"][role="textbox"]',
    '[class*="dql" i] [contenteditable="true"]',
    '[class*="editor" i] [contenteditable="true"]',
    '.monaco-editor [role="textbox"]',
    '[role="textbox"]'
  ];
  /* 兜底：普通 textarea（老版本页面 / 其他查看器） */
  const FALLBACK_SELECTORS = [
    'textarea[placeholder*="DQL" i]',
    'textarea[placeholder*="dql" i]',
    '[class*="dql" i] textarea',
    '[class*="query" i] textarea',
    '.monaco-editor textarea',
    'textarea'
  ];

  /* 插件自己的面板不能被当成目标编辑器 */
  function isOwnNode(n) {
    return !!(n.closest && n.closest('.gct-panel'));
  }
  function isVisible(n) {
    const r = n.getBoundingClientRect();
    return r.width > 120 && r.height > 14;
  }
  function textOf(n) {
    if (n.value != null) return n.value;
    return n.innerText != null ? n.innerText : (n.textContent || '');
  }

  function pickFrom(selectors) {
    let best = null;
    let bestScore = -1;
    for (const sel of selectors) {
      let nodes = [];
      try { nodes = document.querySelectorAll(sel); } catch (e) { continue; }
      for (const n of nodes) {
        if (isOwnNode(n) || !isVisible(n)) continue;
        if (n.disabled || n.readOnly) continue;
        const r = n.getBoundingClientRect();
        /* 内容像 DQL/PromQL 的优先，其次比面积（主编辑器通常最大） */
        const looksQuery = /[A-Za-z]{1,2}::|[a-zA-Z_]\w*\s*(\(|\{)/.test(textOf(n));
        const score = (looksQuery ? 1e9 : 0) + r.width * r.height;
        if (score > bestScore) { bestScore = score; best = n; }
      }
      if (best && /[A-Za-z]{1,2}::/.test(textOf(best))) return best;
    }
    return best;
  }

  function findTarget() {
    if (demo) return document.querySelector(demo.target);
    return pickFrom(EDITOR_SELECTORS) || pickFrom(FALLBACK_SELECTORS);
  }

  let target = null;

  function read() {
    if (!target || !document.contains(target)) target = findTarget();
    if (!target) return '';
    return textOf(target);
  }

  function write(text) {
    if (!target || !document.contains(target)) target = findTarget();
    if (!target) {
      window.alert('未找到控制台的查询编辑器。请先打开一个查看器 / 指标分析页面。');
      return;
    }
    target.focus();
    if (target.value != null) {
      /* 走原生 setter，兼容 React/Vue 受控组件 */
      const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value');
      if (setter && setter.set) setter.set.call(target, text);
      else target.value = text;
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    /* contenteditable：全选后 insertText，触发 beforeinput，CodeMirror/Monaco 才会同步内部状态 */
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(target);
      sel.removeAllRanges();
      sel.addRange(range);
      let ok = false;
      try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
      if (!ok || textOf(target).trim() !== text.trim()) {
        target.textContent = text;
        target.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
      }
    } catch (e) {
      target.textContent = text;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  /* SPA 页面编辑器可能被重建，兜底刷新引用 */
  const mo = new MutationObserver(() => {
    if (!target || !document.contains(target)) target = findTarget();
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });

  function boot() {
    if (!window.GCT || !window.GCTStore) return;
    /* 面板标题上显示版本，方便确认新代码是否已生效 */
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest) {
        window.GCT_VERSION = chrome.runtime.getManifest().version;
      }
    } catch (e) { /* ignore */ }
    window.GCT.mount({ read, write, demo: !!demo });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
