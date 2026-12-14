/* 内容脚本入口：探测观测云控制台的 DQL 输入框，挂载工作台，并提供读取/回填能力。 */
(function () {
  'use strict';
  if (window.__GCT_CONTENT__) return;
  window.__GCT_CONTENT__ = true;

  /* demo 模式：demo.html 会设置 window.GCT_DEMO = { target: '#fake-dql' } */
  const demo = window.GCT_DEMO || null;

  /* 控制台 DQL 输入框的候选选择器，按优先级排列。
     观测云前端改版后如有变化，只需在这里补充。 */
  const SELECTORS = [
    'textarea[placeholder*="DQL" i]',
    'textarea[placeholder*="dql" i]',
    '[class*="dql" i] textarea',
    '[class*="query" i] textarea',
    '.monaco-editor textarea',
    'textarea'
  ];

  function findTarget() {
    if (demo) return document.querySelector(demo.target);
    for (const sel of SELECTORS) {
      const list = document.querySelectorAll(sel);
      for (const n of list) {
        const r = n.getBoundingClientRect();
        if (r.width > 80 && r.height > 10) return n; // 取第一个可见的
      }
    }
    return null;
  }

  let target = null;

  function read() {
    if (!target) target = findTarget();
    if (!target) return '';
    return target.value != null ? target.value : (target.textContent || '');
  }

  function write(text) {
    if (!target) target = findTarget();
    if (!target) {
      window.alert('未找到控制台的查询输入框。请先打开一个查看器/仪表盘页面。');
      return;
    }
    target.focus();
    if (target.value != null) {
      /* 走原生 setter，兼容 React/Vue 受控组件 */
      const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value');
      if (setter && setter.set) setter.set.call(target, text);
      else target.value = text;
    } else {
      target.textContent = text;
    }
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /* SPA 页面输入框可能被重建，兜底刷新引用 */
  const mo = new MutationObserver(() => {
    if (!target || !document.contains(target)) target = findTarget();
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });

  function boot() {
    if (!window.GCT || !window.GCTStore) return;
    window.GCT.mount({ read, write, demo: !!demo });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
