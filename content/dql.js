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
      .replace(/([A-Za-z_]\w*) \(/g, '$1(')   /* 函数名与左括号之间不留空格 */
      .replace(/(`[^`]*`)\s+\(/g, '$1(')      /* 反引号字段与左括号之间不留空格 */
      .replace(/\s+:/g, ':')                  /* 冒号前后不留空格，如 M::entity:(...) */
      .replace(/([^:]):\s+\(/g, '$1:(')       /* 指标语法 entity:(...) 保持紧凑 */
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
    /* sum by (host) (...) 是一个整体，不要拆行 */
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

  /* ================= 语法校验 =================
     返回 { ok, lang, errors[], warnings[] }，用于回填前拦截非法内容。 */
  function pairErrors(src) {
    const errs = [];
    const pairs = { '(': ')', '[': ']', '{': '}' };
    const stack = [];
    let inTick = false, inS = false, inD = false;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (c === '\\') { i++; continue; }
      if (inTick) { if (c === '`') inTick = false; continue; }
      if (inS) { if (c === "'") inS = false; continue; }
      if (inD) { if (c === '"') inD = false; continue; }
      if (c === '`') { inTick = true; continue; }
      if (c === "'") { inS = true; continue; }
      if (c === '"') { inD = true; continue; }
      if (pairs[c]) { stack.push({ ch: c, i }); continue; }
      if (c === ')' || c === ']' || c === '}') {
        const top = stack.pop();
        if (!top) errs.push('多余的右括号 ' + c);
        else if (pairs[top.ch] !== c) errs.push('括号不匹配：' + top.ch + ' 与 ' + c);
      }
    }
    if (inTick) errs.push('反引号 ` 未闭合');
    if (inS) errs.push('单引号未闭合');
    if (inD) errs.push('双引号未闭合');
    if (stack.length) errs.push('缺少右括号 ' + stack.map(s => pairs[s.ch]).join(' '));
    return errs;
  }

  /* 明显是接口请求体（JSON），不是查询语句 */
  function looksLikeRequestBody(t) {
    if (/^[\[{]/.test(t)) return true;
    if (/"(queries|timeRange|disableSampling|disable_sampling|disableTruncate|disable_truncate|tz)"\s*:/.test(t)) return true;
    if (/^\s*"[A-Za-z_]+"\s*:/.test(t)) return true;
    return false;
  }

  function validate(src) {
    const text = String(src == null ? '' : src).trim();
    if (!text) return { ok: false, lang: null, errors: ['内容为空'], warnings: [] };
    if (looksLikeRequestBody(text)) {
      return {
        ok: false, lang: null,
        errors: ['这是接口请求体（JSON），不是查询语句。请只粘贴 q 字段里的语句'],
        warnings: []
      };
    }

    const errors = [];
    const warnings = [];
    const isShow = /^SHOW_[A-Z_]+\s*\(/i.test(text);
    const lang = detectLang(text) || (isShow ? 'DQL' : null);

    if (!lang) {
      if (!/^[A-Za-z]{1,2}::/.test(text)) {
        errors.push('缺少命名空间：DQL 需以 M:: / L:: / T:: / R:: 开头');
      } else {
        errors.push('无法识别为 DQL 或 PromQL');
      }
    }

    if (lang === 'DQL') {
      if (!/^[A-Za-z]{1,2}::/.test(text) && !isShow) {
        errors.push('DQL 需以命名空间开头，例如 M::`cpu`(...)');
      }
      const mLimit = text.match(/\bLIMIT\s+(\S+)/i);
      if (mLimit && !/^\d+[,)]?/.test(mLimit[1])) {
        errors.push('LIMIT 后面应为整数，当前是 ' + mLimit[1]);
      }
      if (/\bBY\s*$/i.test(text)) errors.push('BY 后面缺少分组字段');
      const mBy = text.match(/\bBY\s+([^\s\[]+)/i);
      if (mBy && !/^[`\w.\-]+$/.test(mBy[1])) warnings.push('BY 后面的字段建议用反引号包裹');
      if (/\{\s*\}/.test(text)) warnings.push('过滤条件 { } 为空，可删掉');
    }

    if (lang === 'PromQL') {
      const mRange = text.match(/\[([^\]]*)\]/);
      if (mRange && !/^\d+[smhdwy]$/.test(mRange[1].trim())) {
        errors.push('PromQL 时间范围应形如 [5m]，当前是 [' + mRange[1] + ']');
      }
      if (/::/.test(text)) errors.push('PromQL 里不应出现 DQL 的 :: 命名空间');
    }

    for (const e of pairErrors(text)) errors.push(e);
    return { ok: errors.length === 0, lang, errors, warnings };
  }

  window.DQL = {
    tokenize, tokenizePQL, detectLang, highlightHTML, format,
    formatDQL, formatPQL, extractQuery, findScanBytes, validate,
    KEYWORDS, FUNCTIONS, PQL_KEYWORDS, PQL_FUNCS
  };
})();
