/* MAIN world 注入脚本：包装页面 fetch / XHR / WebSocket，对请求计时。
   - TRACE：所有请求都上报一条轻量诊断（URL/方法/耗时/状态/是否命中），供面板「诊断」区展示；
   - TIMING：只有疑似查询的请求才计入统计，并尽量提取语句与扫描量。
   注意：MAIN world 与 ISOLATED world 的 window 不共享，本文件必须自包含。 */
(function () {
  'use strict';
  if (window.__GCT_MAIN__) return;
  window.__GCT_MAIN__ = true;

  /* 给 ISOLATED world 留一个可见标记：两个 world 共享 DOM，不共享 JS 全局。
     值 '1' = 跑在页面上下文（正常）；'isolated' = 被注入到隔离环境，hook 不到页面请求。 */
  function markReady() {
    var isolated = (typeof chrome !== 'undefined') && !!(chrome.runtime && chrome.runtime.id);
    try { document.documentElement.setAttribute('data-gct-main', isolated ? 'isolated' : '1'); } catch (e) { /* ignore */ }
    try { window.postMessage({ source: 'GCT', type: 'READY', isolated: isolated }, '*'); } catch (e) { /* ignore */ }
  }
  markReady();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', markReady, { once: true });
  }

  /* URL 命中规则：宁可宽一点。多出来的请求只会进「诊断」列表，不会计入统计。 */
  var HIT = /(dql|promql|prometheus|query|search|series|metric|measurement|graphql|influx|sql|df[-_]?api)/i;
  /* 静态资源直接跳过，避免诊断列表被噪音占满 */
  var SKIP = /\.(js|mjs|css|png|jpe?g|gif|svg|webp|woff2?|ttf|otf|ico|map)(\?|#|$)/i;

  function detectLang(q) {
    if (!q) return null;
    if (/[A-Za-z]{1,2}::/.test(q)) return 'DQL';
    if (/\[[0-9]+[smhdwy]\]/.test(q)) return 'PromQL';
    if (/\b(rate|irate|increase|histogram_quantile|label_replace|avg_over_time|sum_over_time|topk|bottomk|quantile)\s*\(/.test(q)) return 'PromQL';
    if (/[a-zA-Z_:][a-zA-Z0-9_:]*\s*\{[^}]*=~?"[^"]*"/.test(q)) return 'PromQL';
    return null;
  }

  /* 请求体可能是 string / URLSearchParams / FormData / 普通对象 / ReadableStream */
  function bodyToString(body) {
    if (!body) return '';
    try {
      if (typeof body === 'string') return body;
      if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return body.toString();
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        var out = [];
        body.forEach(function (v, k) {
          if (typeof v === 'string') out.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
        });
        return out.join('&');
      }
      if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return '';
      if (typeof body === 'object') return JSON.stringify(body);
    } catch (e) { /* ignore */ }
    return '';
  }

  /* 宽松判定：像一条查询语句（而不是 id、url、时间戳这类字段） */
  function looksLikeQuery(s) {
    if (typeof s !== 'string') return false;
    var t = s.trim();
    if (t.length < 3 || t.length > 1000) return false;
    if (/^[\[{]/.test(t)) return false;
    if (/^https?:\/\//i.test(t)) return false;
    return /[()\[\]`{}:=<>]|::/.test(t);
  }

  function extractQuery(body) {
    if (!body) return '';
    var s = typeof body === 'string' ? body : '';
    if (!s) return '';

    var KEYS = ['dql', 'promql', 'query', 'sql', 'expr', 'expression', 'ql', 'q'];
    var ARRS = ['queries', 'query_list', 'queryList', 'statements'];

    function scanObject(o, strong) {
      if (!o || typeof o !== 'object') return '';
      for (var i = 0; i < KEYS.length; i++) {
        var v = o[KEYS[i]];
        if (typeof v !== 'string') continue;
        if (detectLang(v)) return v;
        if (!strong && looksLikeQuery(v)) return v.trim();
      }
      return '';
    }

    try {
      var j = JSON.parse(s);
      var hit;
      /* 1) 顶层强特征（DQL / PromQL） */
      hit = scanObject(j, true);
      if (hit) return hit;
      /* 2) queries[] 里的强特征 */
      var a, k;
      for (a = 0; a < ARRS.length; a++) {
        var arr = j[ARRS[a]];
        if (!Array.isArray(arr)) continue;
        for (k = 0; k < arr.length; k++) {
          hit = scanObject(arr[k], true);
          if (hit) return hit;
        }
      }
      /* 3) 宽松退回：观测云指标查询形如 {queries:[{q:"SHOW_MEASUREMENT()"}]} */
      hit = scanObject(j, false);
      if (hit) return hit;
      for (a = 0; a < ARRS.length; a++) {
        var arr2 = j[ARRS[a]];
        if (!Array.isArray(arr2)) continue;
        for (k = 0; k < arr2.length; k++) {
          hit = scanObject(arr2[k], false);
          if (hit) return hit;
        }
      }
    } catch (e) { /* not json */ }

    var m = s.match(/[A-Za-z]{1,2}::[^\n"&]{0,500}/);
    if (m) return m[0];
    m = s.match(/[a-zA-Z_:][\w:]*\s*\{[^}]{0,300}\}\s*(?:\[[0-9]+[smhdwy]\])?[^\n"&]{0,300}/);
    return m ? m[0] : '';
  }

  function findScanBytes(json, depth) {
    if (!json || typeof json !== 'object' || (depth || 0) > 4) return 0;
    var HOT = ['scan_bytes', 'scanBytes', 'total_scan_bytes', 'scanned_bytes', 'cost_bytes', 'scan_size'];
    for (var i = 0; i < HOT.length; i++) {
      if (typeof json[HOT[i]] === 'number' && json[HOT[i]] > 0) return json[HOT[i]];
    }
    var keys = Object.keys(json);
    for (var k = 0; k < keys.length; k++) {
      var v = json[keys[k]];
      if (v && typeof v === 'object') {
        var r = findScanBytes(v, (depth || 0) + 1);
        if (r > 0) return r;
      }
    }
    return 0;
  }

  /* 清洗提取结果：请求体 JSON 片段不是查询语句，直接丢掉 */
  function cleanQuery(q) {
    var t = String(q || '').trim();
    if (!t) return '';
    if (/^[\[{]/.test(t)) return '';
    if (/"[A-Za-z_]+"\s*:/.test(t)) return '';
    return t.slice(0, 1000);
  }

  /* ---- 消息上报 ---- */
  function trace(method, url, duration, status, hit, note, q) {
    try {
      window.postMessage({
        source: 'GCT', type: 'TRACE',
        method: method, url: String(url).slice(0, 400),
        duration: Math.round(duration || 0),
        status: status || 0,
        hit: !!hit,
        note: note || '',
        q: cleanQuery(q).slice(0, 160),
        t: Date.now()
      }, '*');
    } catch (e) { /* ignore */ }
  }
  function timing(url, duration, ok, body, json, q, method) {
    try {
      window.postMessage({
        source: 'GCT', type: 'TIMING',
        url: String(url).slice(0, 400),
        method: method || '',
        duration: Math.round(duration || 0),
        ok: !!ok,
        query: cleanQuery(q || extractQuery(body)),
        scan: json ? findScanBytes(json, 0) : 0
      }, '*');
    } catch (e) { /* ignore */ }
  }

  /* ---- fetch ---- */
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function () {
      var args = Array.prototype.slice.call(arguments);
      var req = args[0];
      var url = typeof req === 'string' ? req : ((req && req.url) || '');
      var method = ((args[1] && args[1].method) || (req && req.method) || 'GET');
      if (!url || SKIP.test(url)) return origFetch.apply(this, args);

      var body = bodyToString((args[1] && args[1].body) || (req && req.body));
      var q = extractQuery(body);
      var matched = HIT.test(url) || !!q;
      var t0 = performance.now();

      return origFetch.apply(this, args).then(function (res) {
        var dt = performance.now() - t0;
        var ct = '';
        try { ct = res.headers.get('content-type') || ''; } catch (e) { /* ignore */ }
        var isJson = ct.indexOf('json') >= 0;
        trace(method, url, dt, res.status, matched, isJson ? 'json' : ct.split(';')[0].slice(0, 24), q);

        if (!matched) return res;

        if (isJson) {
          /* 只有疑似查询才读响应体，避免给普通请求带来额外开销 */
          return res.clone().json().then(function (json) {
            timing(url, dt, res.ok, body, json, q, method);
            return res;
          }, function () {
            timing(url, dt, res.ok, body, null, q, method);
            return res;
          });
        }
        timing(url, dt, res.ok, body, null, q, method);
        return res;
      }, function (err) {
        var dt = performance.now() - t0;
        trace(method, url, dt, 0, matched, 'network-error');
        if (matched) timing(url, dt, false, body, null, q, method);
        throw err;
      });
    };
  }

  /* ---- XMLHttpRequest ---- */
  var XO = window.XMLHttpRequest.prototype.open;
  var XS = window.XMLHttpRequest.prototype.send;
  window.XMLHttpRequest.prototype.open = function (method, url) {
    this.__gct = {
      url: String(url || ''),
      method: method || 'GET',
      skip: SKIP.test(String(url || '')),
      hit: HIT.test(String(url || ''))
    };
    return XO.apply(this, arguments);
  };
  window.XMLHttpRequest.prototype.send = function (body) {
    var meta = this.__gct;
    if (meta && meta.url && !meta.skip) {
      var self = this;
      var t0 = performance.now();
      var bodyStr = bodyToString(body);
      var q = extractQuery(bodyStr);
      var matched = meta.hit || !!q;
      this.addEventListener('loadend', function () {
        var dt = performance.now() - t0;
        var status = 0;
        try { status = self.status; } catch (e) { /* ignore */ }
        trace(meta.method, meta.url, dt, status, matched, 'xhr', q);
        if (!matched) return;
        var json = null;
        try {
          if (self.responseType === 'json') json = self.response;
          else if (self.responseType === '' || self.responseType === 'text') {
            var txt = self.responseText;
            if (txt && txt.length < 2000000) json = JSON.parse(txt);
          }
        } catch (e) { /* ignore */ }
        timing(meta.url, dt, status >= 200 && status < 400, bodyStr, json, q, meta.method);
      });
    }
    return XS.apply(this, arguments);
  };

  /* ---- WebSocket：只登记连接，判断查询是否走长连接 ---- */
  var OrigWS = window.WebSocket;
  if (OrigWS) {
    var WS = function (url, protocols) {
      var ws = protocols === undefined ? new OrigWS(url) : new OrigWS(url, protocols);
      try { trace('WS', url, 0, 0, false, 'websocket'); } catch (e) { /* ignore */ }
      return ws;
    };
    WS.prototype = OrigWS.prototype;
    WS.CONNECTING = 0; WS.OPEN = 1; WS.CLOSING = 2; WS.CLOSED = 3;
    window.WebSocket = WS;
  }

  /* ---- EventSource（SSE）：同样只登记 ---- */
  var OrigES = window.EventSource;
  if (OrigES) {
    var ES = function (url, config) {
      try { trace('SSE', url, 0, 0, false, 'eventsource'); } catch (e) { /* ignore */ }
      return new OrigES(url, config);
    };
    ES.prototype = OrigES.prototype;
    window.EventSource = ES;
  }
})();
