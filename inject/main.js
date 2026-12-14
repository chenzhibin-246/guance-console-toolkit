/* MAIN world 注入脚本：包装页面 fetch / XHR，对疑似查询类请求计时，
   并尽量从请求体里提取 DQL、从响应里提取扫描量，通过 postMessage 回传给内容脚本。
   注意：MAIN world 与 ISOLATED world 的 window 不共享，本文件必须自包含。 */
(function () {
  'use strict';
  if (window.__GCT_MAIN__) return;
  window.__GCT_MAIN__ = true;

  const MATCH = /dql|promql|prometheus|query|search|v1\/(query|data)/i;

  function detectLang(q) {
    if (!q) return null;
    if (/[A-Za-z]{1,2}::/.test(q)) return 'DQL';
    if (/\[[0-9]+[smhdwy]\]/.test(q)) return 'PromQL';
    if (/\b(rate|irate|increase|histogram_quantile|label_replace|avg_over_time|sum_over_time|topk|bottomk|quantile)\s*\(/.test(q)) return 'PromQL';
    if (/[a-zA-Z_:][a-zA-Z0-9_:]*\s*\{[^}]*=~?"[^"]*"/.test(q)) return 'PromQL';
    return null;
  }

  function extractQuery(body) {
    if (!body) return '';
    let s = typeof body === 'string' ? body : '';
    if (!s) return '';
    try {
      const j = JSON.parse(s);
      for (const k of ['dql', 'promql', 'query', 'q', 'sql', 'expr', 'expression', 'ql']) {
        if (typeof j[k] === 'string' && detectLang(j[k])) return j[k];
      }
      if (Array.isArray(j.queries)) {
        for (const sub of j.queries) {
          if (!sub || typeof sub !== 'object') continue;
          for (const k of ['dql', 'promql', 'query', 'expr']) {
            if (typeof sub[k] === 'string' && detectLang(sub[k])) return sub[k];
          }
        }
      }
    } catch (e) { /* not json */ }
    let m = s.match(/[A-Za-z]{1,2}::[^\n"&]{0,500}/);
    if (m) return m[0];
    m = s.match(/[a-zA-Z_:][\w:]*\s*\{[^}]{0,300}\}\s*(?:\[[0-9]+[smhdwy]\])?[^\n"&]{0,300}/);
    return m ? m[0] : '';
  }

  function findScanBytes(json, depth) {
    if (!json || typeof json !== 'object' || (depth || 0) > 4) return 0;
    for (const k of ['scan_bytes', 'scanBytes', 'total_scan_bytes', 'scanned_bytes', 'cost_bytes']) {
      if (typeof json[k] === 'number' && json[k] > 0) return json[k];
    }
    for (const k of Object.keys(json)) {
      const v = json[k];
      if (v && typeof v === 'object') {
        const r = findScanBytes(v, (depth || 0) + 1);
        if (r > 0) return r;
      }
    }
    return 0;
  }

  function report(url, duration, ok, body, respJson) {
    try {
      window.postMessage({
        source: 'GCT',
        type: 'TIMING',
        url: String(url).slice(0, 200),
        duration: Math.round(duration),
        ok: !!ok,
        query: extractQuery(body),
        scan: respJson ? findScanBytes(respJson, 0) : 0
      }, '*');
    } catch (e) { /* ignore */ }
  }

  /* ---- fetch ---- */
  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = async function () {
      const args = Array.from(arguments);
      const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
      if (!MATCH.test(url)) return origFetch.apply(this, args);
      let body = '';
      try { body = (args[1] && args[1].body) || (args[0] && args[0].body) || ''; } catch (e) { /* ignore */ }
      const t0 = performance.now();
      try {
        const res = await origFetch.apply(this, args);
        const dt = performance.now() - t0;
        let json = null;
        try {
          const clone = res.clone();
          const ct = (res.headers.get('content-type') || '');
          if (ct.includes('json')) json = await clone.json();
        } catch (e) { /* ignore */ }
        report(url, dt, res.ok, body, json);
        return res;
      } catch (err) {
        report(url, performance.now() - t0, false, body, null);
        throw err;
      }
    };
  }

  /* ---- XMLHttpRequest ---- */
  const O = window.XMLHttpRequest.prototype.open;
  const S = window.XMLHttpRequest.prototype.send;
  window.XMLHttpRequest.prototype.open = function (method, url) {
    this.__gctUrl = url;
    this.__gctHit = MATCH.test(String(url));
    return O.apply(this, arguments);
  };
  window.XMLHttpRequest.prototype.send = function (body) {
    if (this.__gctHit) {
      const t0 = performance.now();
      const self = this;
      this.addEventListener('loadend', function () {
        let json = null;
        try { json = JSON.parse(self.responseText); } catch (e) { /* ignore */ }
        report(self.__gctUrl, performance.now() - t0, self.status >= 200 && self.status < 400, body, json);
      });
    }
    return S.apply(this, arguments);
  };
})();
