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
    /* CodeMirror 6：每行是 .cm-line，textContent 不带换行，逐行拼；innerText 在编辑器里会丢字，不能用 */
    if (n.querySelectorAll) {
      const lines = n.querySelectorAll('.cm-line');
      if (lines.length) {
        return Array.prototype.map.call(lines, function (l) { return l.textContent; }).join('\n');
      }
    }
    return n.textContent != null ? n.textContent : '';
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

  /* 可视化模式（简单查询表单）没有 DQL 文本编辑器：找「展开查询编辑器」按钮切到文本模式 */
  function findExpandBtn() {
    const btns = document.querySelectorAll('button, a');
    for (const b of btns) {
      if (isOwnNode(b)) continue;
      const label = (b.getAttribute('aria-label') || '') + ' ' + (b.title || '') + ' ' + (b.textContent || '');
      if (/展开查询编辑器|展开编辑/.test(label)) return b;
    }
    return null;
  }

  function normalize(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function doWrite(el, text) {
    el.focus();
    if (el.value != null) {
      /* 走原生 setter，兼容 React/Vue 受控组件 */
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value');
      if (setter && setter.set) setter.set.call(el, text);
      else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }

    /* contenteditable（CodeMirror 等）：不要直接改 textContent，会破坏编辑器内部 DOM/状态。
       依次尝试：全选 + insertText → 模拟粘贴 → 再 insertText。 */
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (e) { /* ignore */ }

    try {
      document.execCommand('insertText', false, text);
    } catch (e) { /* ignore */ }
    if (normalize(textOf(el)) === normalize(text)) return;

    /* 回退：合成 paste 事件（CodeMirror 会读取 clipboardData 并替换选区） */
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      el.dispatchEvent(new ClipboardEvent('paste', {
        clipboardData: dt, bubbles: true, cancelable: true
      }));
    } catch (e) { /* ignore */ }
    if (normalize(textOf(el)) === normalize(text)) return;

    /* 最后手段：逐字符键盘事件（CodeMirror 原生处理，不破坏内部结构） */
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      for (let i = 0; i < text.length; i++) {
        el.dispatchEvent(new InputEvent('beforeinput', {
          bubbles: true, cancelable: true, inputType: 'insertText', data: text[i]
        }));
      }
    } catch (e) { /* ignore */ }
  }

  function write(text) {
    if (!target || !document.contains(target)) target = findTarget();
    if (target) { doWrite(target, text); return; }

    /* 当前可能处于可视化编辑模式：自动展开 DQL 编辑器后再写 */
    const btn = findExpandBtn();
    if (btn) {
      btn.click();
      setTimeout(() => {
        target = findTarget();
        if (target) doWrite(target, text);
        else window.alert('已点击「展开查询编辑器」，但没找到 DQL 输入框，请再点一次「回填到控制台」。');
      }, 500);
      return;
    }
    window.alert('未找到控制台的查询编辑器。请先打开一个查看器 / 指标分析页面。');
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
