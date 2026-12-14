/* 查询语句核心库：DQL + PromQL 的词法分析 / 语法高亮 / 格式化 / 语言识别。
   纯函数，无依赖，挂到 window.DQL（名字保留，内含两种语言）。 */
(function () {
  'use strict';

  /* ================= DQL ================= */
  const KEYWORDS = [
    'AS', 'BY', 'WITH', 'ROLLUP', 'LIMIT', 'OFFSET', 'SLIMIT', 'SOFFSET',
    'ORDER', 'DESC', 'ASC', 'FILTER', 'IN', 'NOT', 'AND', 'OR', 'SHOW'
  ];
  const FUNCTIONS = [
    'count', 'sum', 'avg', 'min', 'max', 'last', 'first', 'mean', 'median',
    'percentile', 'stddev', 'rate', 'irate', 'derivative', 'difference',
    'moving_average', 'top', 'bottom', 'elapsed', 'histogram', 'cardinality',
    'distinct', 'fill', 'abs', 'ceil', 'floor', 'round', 'sqrt', 'exp', 'log', 'ln'
  ];

  /* 规则按优先级排列：越长/越特殊的越靠前 */
  const DQL_RULES = [
    ['ns',   /^[A-Za-z]{1,2}::/],
    ['time', /^\[(?:now(?:-\d+[smhdw])?|\d+[smhdwMy]?|\d{4}-\d{2}-\d{2}[^\]:]*)(?::(?:now(?:-\d+[smhdw])?|\d+[smhdwMy]?|\d{4}-\d{2}-\d{2}[^\]]*))?\]/],
    ['bt',   /^`[^`]*`/],
    ['str',  /^'(?:[^'\\]|\\.)*'/],
    ['str',  /^"(?:[^"\\]|\\.)*"/],
    ['num',  /^\d+(?:\.\d+)?/],
    ['word', /^[A-Za-z_][\w.]*/],
    ['op',   /^(=~|!~|!=|>=|<=|<>|=|>|<|\+|-|\*|\/|%)/],
    ['punc', /^[(){}\[\],:]/],
    ['ws',   /^\s+/]
  ];

  function classifyDQL(v, after) {
    const upper = v.toUpperCase();
    if (KEYWORDS.includes(upper)) return 'kw';
    if (FUNCTIONS.includes(v.toLowerCase()) && after.startsWith('(')) return 'fn';
    return 'ident';
  }

  /* ================= PromQL ================= */
  const PQL_KEYWORDS = [
    'and', 'or', 'unless', 'by', 'without', 'on', 'ignoring',
    'group_left', 'group_right', 'offset', 'bool'
  ];
  const PQL_FUNCS = [
    'sum', 'avg', 'min', 'max', 'count', 'stddev', 'stdvar', 'topk', 'bottomk',
    'quantile', 'count_values', 'rate', 'irate', 'increase', 'delta', 'idelta',
    'deriv', 'histogram_quantile', 'label_replace', 'label_join', 'abs', 'ceil',
    'floor', 'round', 'sqrt', 'exp', 'ln', 'log2', 'log10', 'sort', 'sort_desc',
    'time', 'vector', 'scalar', 'reset', 'changes', 'avg_over_time',
    'sum_over_time', 'min_over_time', 'max_over_time', 'last_over_time',
    'count_over_time'
  ];

  const PQL_RULES = [
    ['time', /^\[(?:\d+[smhdwy])+(?::(?:\d+[smhdwy])*)?\]/],
    ['str',  /^"(?:[^"\\]|\\.)*"/],
    ['str',  /^'(?:[^'\\]|\\.)*'/],
    ['num',  /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/],
    ['dur',  /^\d+[smhdwy]\b/],
    ['word', /^[a-zA-Z_:][a-zA-Z0-9_:]*/],
    ['op',   /^(=~|!~|==|!=|>=|<=|=|>|<|\+|-|\*|\/|%|\^|@)/],
    ['punc', /^[(){}\[\],]/],
    ['ws',   /^\s+/]
  ];

  function classifyPQL(v) {
    const lower = v.toLowerCase();
    if (PQL_KEYWORDS.includes(lower)) return 'kw';
    if (PQL_FUNCS.includes(lower)) return 'fn';
    return 'ident';
  }

  /* ================= 通用词法核心 ================= */
  function coreTokenize(src, rules, classifyWord) {
    const toks = [];
    const s = String(src == null ? '' : src);
    let i = 0, guard = 0;
    while (i < s.length && guard++ < 20000) {
      const rest = s.slice(i);
      let matched = false;
      for (const [type, re] of rules) {
        const m = rest.match(re);
        if (m) {
          let t = type;
          const v = m[0];
          if (t === 'word') {
            const after = rest.slice(v.length).replace(/^\s+/, '');
            t = classifyWord(v, after);
          }
          toks.push({ type: t, value: v });
          i += v.length;
          matched = true;
          break;
        }
      }
      if (!matched) { toks.push({ type: 'other', value: s[i] }); i += 1; }
    }
    return toks;
  }

  function tokenize(src) { return coreTokenize(src, DQL_RULES, classifyDQL); }
  function tokenizePQL(src) { return coreTokenize(src, PQL_RULES, classifyPQL); }

  /* ================= 语言识别 ================= */
  function detectLang(q) {
    if (!q) return null;
    if (/[A-Za-z]{1,2}::/.test(q)) return 'DQL';
    if (/\[[0-9]+[smhdwy]\]/.test(q) && /[)\w]\s*(?:\{|\[|offset\b|$)/.test(q)) return 'PromQL';
    if (/\b(rate|irate|increase|histogram_quantile|label_replace|label_join|avg_over_time|sum_over_time|max_over_time|topk|bottomk|quantile)\s*\(/.test(q)) return 'PromQL';
    if (/^\s*(sum|avg|min|max|count|stddev|stdvar)\s*(by|without|\()/.test(q)) return 'PromQL';
    if (/[a-zA-Z_:][a-zA-Z0-9_:]*\s*\{[^}]*=~?"[^"]*"/.test(q)) return 'PromQL';
    return null;
  }

  /* ================= 高亮 ================= */
  function escapeHTML(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function highlightHTML(src, lang) {
    const use = lang || detectLang(src) || 'DQL';
    const toks = use === 'PromQL' ? tokenizePQL(src) : tokenize(src);
    return toks.map(t => {
      const v = escapeHTML(t.value);
      if (t.type === 'ws' || t.type === 'other') return v;
      return '<span class="dql-' + t.type + '">' + v + '</span>';
    }).join('');
  }

  /* ================= 格式化 ================= */
  const CLAUSE = new Set(['BY', 'WITH', 'ROLLUP', 'LIMIT', 'OFFSET', 'SLIMIT', 'SOFFSET', 'ORDER', 'FILTER']);
  function formatDQL(src) {
    const toks = tokenize(src).filter(t => t.type !== 'ws');
    const parts = [];
    let depth = 0;
    for (const t of toks) {
      let v = t.value;
      if (t.type === 'kw' || t.type === 'ns') v = v.toUpperCase();
      if (t.value === '(') depth += 1;
      if (t.type === 'kw' && CLAUSE.has(v) && depth === 0) {
        parts.push('\n' + v + ' ');
      } else if (t.value === ')') {
        depth = Math.max(0, depth - 1);
        parts.push(') ');
      } else if (t.value === ',') {
        parts.push(depth === 1 ? ',\n  ' : ', ');
      } else if (t.type === 'op') {
        parts.push(' ' + v + ' ');
      } else {
        parts.push(v + ' ');
      }
    }
    let s = parts.join('');
    s = s
      .replace(/[ \t]+\n/g, '\n')
      .replace(/([^\n])[ ]{2,}/g, '$1 ')
      .replace(/\( /g, '(')
      .replace(/ \)/g, ')')
      .replace(/([A-Za-z]{1,2}::) /g, '$1')
      .replace(/ ,/g, ',')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return s;
  }

  /* PromQL 保守格式化：归一空白、标签匹配器去空格、by/without 子句换行 */
  function formatPQL(src) {
    const toks = tokenizePQL(src).filter(t => t.type !== 'ws');
    const parts = [];
    for (const t of toks) {
      const v = t.value;
      if (t.type === 'punc') {
        if (v === '(' || v === '{' || v === '[') parts.push(v);
        else if (v === ')' || v === '}' || v === ']') parts.push(v + ' ');
        else parts.push(', ');
      } else if (t.type === 'op') {
        parts.push(' ' + v + ' ');
      } else {
        parts.push(v + ' ');
      }
    }
    let s = parts.join('');
    s = s
      .replace(/[ ]+/g, ' ')
      .replace(/([({[]) /g, '$1')
      .replace(/ ([)\]}])/g, '$1')
      .replace(/ ,/g, ',')
      .replace(/\s*(=~|!~|==|!=|=)\s*(?=["'])/g, '$1')
      .replace(new RegExp('\\b(' + PQL_FUNCS.join('|') + ') \\(', 'g'), '$1(')
      .replace(/([a-zA-Z_:][\w:]*) \{/g, '$1{')
      .replace(/([\w"'\]}])\s+(\[(?:\d+[smhdwy])+\])/g, '$1$2')
      .trim();
    s = s.replace(/ (by|without) (\([^)]*\))/, '\n$1 $2');
    return s;
  }

  function format(src) {
    return detectLang(src) === 'PromQL' ? formatPQL(src) : formatDQL(src);
  }

  /* ================= 请求体提取 ================= */
  function extractQuery(body) {
    if (!body) return '';
    let s = typeof body === 'string' ? body : '';
    if (!s && body instanceof URLSearchParams) s = body.toString();
    if (!s) return '';
    try {
      const j = JSON.parse(s);
      const keys = ['dql', 'promql', 'query', 'q', 'sql', 'expr', 'expression', 'ql'];
      for (const k of keys) {
        if (typeof j[k] === 'string' && detectLang(j[k])) return j[k];
      }
      if (j.queries && Array.isArray(j.queries)) {
        for (const sub of j.queries) {
          if (!sub || typeof sub !== 'object') continue;
          for (const k of ['dql', 'promql', 'query', 'expr']) {
            if (typeof sub[k] === 'string' && detectLang(sub[k])) return sub[k];
          }
        }
      }
    } catch (e) { /* 不是 JSON，按纯文本兜底 */ }
    let m = s.match(/[A-Za-z]{1,2}::[^\n"&]{0,500}/);
    if (m) return m[0];
    m = s.match(/[a-zA-Z_:][\w:]*\s*\{[^}]{0,300}\}\s*(?:\[[0-9]+[smhdwy]\])?[^\n"&]{0,300}/);
    return m ? m[0] : '';
  }

  /* ================= 响应扫描量提取 ================= */
  function findScanBytes(json, depth) {
    if (!json || typeof json !== 'object' || (depth || 0) > 4) return 0;
    const HOT = ['scan_bytes', 'scanBytes', 'total_scan_bytes', 'scanned_bytes', 'cost_bytes'];
    for (const k of HOT) {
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

  window.DQL = {
    tokenize, tokenizePQL, detectLang, highlightHTML, format,
    formatDQL, formatPQL, extractQuery, findScanBytes,
    KEYWORDS, FUNCTIONS, PQL_KEYWORDS, PQL_FUNCS
  };
})();
