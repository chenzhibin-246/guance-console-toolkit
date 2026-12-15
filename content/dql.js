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
    /* 裸指标选择器（无聚合、无窗口）：cpu_usage_idle / cpu_usage_idle{host="a"} */
    if (/^[A-Za-z_:][\w:]*\s*(\{[^}]*\})?\s*$/.test(q.trim())) return 'PromQL';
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
      /* 观测云 DQL：数据源必须写具体名称，通配用 re('正则')；没有 L::* / M::* 这种写法 */
      if (/\b[A-Za-z]{1,2}::\s*\*/.test(text)) {
        errors.push('数据源名不能是 *，请写具体来源名（如 L::`nginx`）；要匹配多个用 re(\'正则\')');
      }
      /* 正则过滤用 re('正则')，不是 =~ /.../ */
      if (/[=!]~\s*\//.test(text)) {
        errors.push('正则过滤请用 re(\'正则\') 写法，如 `status` = re(\'^5[0-9]{2}$\')，不支持 =~ /.../');
      }
      /* 链路追踪 T::：status 是错误状态（ok/error），HTTP 状态码字段是 code */
      if (/^\s*T\s*::/i.test(text) && /`?status`?\s*=\s*(?:re\s*\(\s*['"]|['"])\^?5/.test(text)) {
        warnings.push('链路追踪里 `status` 是错误状态（ok/error），HTTP 状态码请用 `code`，例如 { `code` = re(\'^5[0-9]{2}$\') }');
      }
      const mLimit = text.match(/\bLIMIT\s+(\S+)/i);
      if (mLimit && !/^\d+[,)]?/.test(mLimit[1])) {
        errors.push('LIMIT 后面应为整数，当前是 ' + mLimit[1]);
      }
      if (/\bBY\s*$/i.test(text)) errors.push('BY 后面缺少分组字段');
      const mBy = text.match(/\bBY\s+([^\s,\[]+)/i);
      if (mBy && !/^`[^`]+`$/.test(mBy[1])) warnings.push('BY 后面的字段建议用反引号包裹');
      if (/\{\s*\}/.test(text)) warnings.push('过滤条件 { } 为空，可删掉');
      const mWin = text.match(/\[([0-9]+[A-Za-z]*)\]/);
      if (mWin && !/^[0-9]+[smhdwy]$/.test(mWin[1])) {
        errors.push('时间窗口单位应为 s/m/h/d/w/y，当前是 [' + mWin[1] + ']');
      }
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

  /* ================= DQL <-> PromQL 互转 =================
     说明：两种语言表达能力不完全等价（窗口、多指标聚合、LIMIT 等），
     转换结果用于“照着一改”，warnings 会列出被忽略/需人工核对的部分。 */
  function stripTick(s) { return String(s || '').trim().replace(/^`+|`+$/g, ''); }
  function tick(s) { return '`' + stripTick(s) + '`'; }

  function matchBalanced(src, openIdx) {
    let depth = 0, inTick = false, inS = false, inD = false;
    for (let i = openIdx; i < src.length; i++) {
      const c = src[i];
      if (c === '\\') { i++; continue; }
      if (inTick) { if (c === '`') inTick = false; continue; }
      if (inS) { if (c === "'") inS = false; continue; }
      if (inD) { if (c === '"') inD = false; continue; }
      if (c === '`') { inTick = true; continue; }
      if (c === "'") { inS = true; continue; }
      if (c === '"') { inD = true; continue; }
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) return i; }
    }
    return -1;
  }

  const DQL2PQL_FN = {
    avg: 'avg', min: 'min', max: 'max', sum: 'sum', count: 'count',
    rate_over_count: 'rate', increase_over_count: 'increase',
    derivative: 'deriv', moving_avg: 'avg_over_time',
    last: 'last_over_time', first: 'first_over_time',
    max_over_count: 'max_over_time', min_over_count: 'min_over_time',
    sum_over_count: 'sum_over_time', count_over_count: 'count_over_time',
    abs: 'abs', count_distinct: 'count'
  };
  const PQL2DQL_FN = {
    avg: 'avg', min: 'min', max: 'max', sum: 'sum', count: 'count',
    rate: 'rate_over_count', irate: 'rate_over_count', increase: 'increase_over_count',
    deriv: 'derivative', avg_over_time: 'moving_avg',
    last_over_time: 'last', first_over_time: 'first',
    max_over_time: 'max_over_count', min_over_time: 'min_over_count',
    sum_over_time: 'sum_over_count', count_over_time: 'count_over_count',
    abs: 'abs', delta: 'derivative', idelta: 'derivative'
  };
  const RANGE_FNS = ['rate', 'irate', 'increase', 'deriv', 'delta', 'idelta',
    'avg_over_time', 'last_over_time', 'first_over_time', 'max_over_time',
    'min_over_time', 'sum_over_time', 'count_over_time'];

  /* DQL→PromQL 时记下「指标集_字段」的原始边界（如 kube_pod_restarts → kube_pod / restarts），
     PromQL→DQL 反向转换时优先复用，避免按第一个下划线拆错（同一页面会话内有效） */
  const metricNameCache = {};

  /* 解析 M::measurement:(agg(field) [AS alias]) { tag = 'v' } [1h] BY tag1, tag2 [LIMIT n] */
  function parseDqlMetric(src) {
    let s = String(src || '').trim().replace(/\s+/g, ' ');
    /* 只有指标命名空间 M:: 能转 PromQL（L:: 日志 / T:: 链路等没有对应） */
    if (!/^[Mm]\s*::/.test(s)) return null;
    s = s.replace(/^[Mm]\s*::\s*/, '');

    const mm = s.match(/^(`[^`]*`|[^\s:(]+)/);
    if (!mm) return null;
    const measurement = stripTick(mm[1]);
    s = s.slice(mm[0].length).trim();
    if (s.startsWith(':')) s = s.slice(1).trim();
    if (!s.startsWith('(')) return null;
    const close = matchBalanced(s, 0);
    if (close < 0) return null;
    const inner = s.slice(1, close).trim();
    s = s.slice(close + 1).trim();

    let agg = '', fields = [], alias = '';
    const am = inner.match(/^([A-Za-z_]\w*)\s*\(([\s\S]*)\)\s*(?:AS\s+(`[^`]+`|[^\s]+))?$/i);
    if (am) {
      agg = am[1].toLowerCase();
      fields = am[2].split(',').map(x => stripTick(x.trim())).filter(Boolean);
      alias = am[3] ? stripTick(am[3]) : '';
    } else if (/^`[^`]+`$/.test(inner) || /^[A-Za-z_][\w.]*$/.test(inner)) {
      /* M::`cpu`(`usage_idle`) 这种直接选字段、没有聚合函数 */
      fields = [stripTick(inner)];
    } else {
      return null;
    }

    /* 时间窗口 [5m]：可能写在过滤前/后/BY 后，先统一摘出来 */
    let range = '';
    const rmAll = s.match(/\[([0-9]+[smhdwy])\]/i);
    if (rmAll) {
      range = rmAll[1];
      s = s.replace(rmAll[0], ' ').replace(/\s+/g, ' ').trim();
    }

    /* 过滤条件 { tag = 'v', k2 =~ 'v' } */
    const labels = [];
    const fm = s.match(/\{\s*([\s\S]*?)\s*\}/);
    if (fm) {
      for (const part of fm[1].split(',')) {
        const kv = part.match(/^\s*(`[^`]*`|[A-Za-z_][\w-]*)\s*(=|!=|=~|!~|IN|NOT IN)\s*(['"])(.*?)\3\s*$/i);
        if (kv) labels.push({ k: stripTick(kv[1]), op: kv[2], v: kv[4] });
      }
      s = s.replace(fm[0], ' ').replace(/\s+/g, ' ').trim();
    }

    /* 先摘 LIMIT，再解析 BY，避免 LIMIT 混进分组字段 */
    let limit = 0;
    const lm = s.match(/LIMIT\s+(\d+)/i);
    if (lm) {
      limit = parseInt(lm[1], 10);
      s = s.replace(lm[0], ' ').replace(/\s+/g, ' ').trim();
    }

    let by = [];
    const bm = s.match(/BY\s+([\s\S]+)$/i);
    if (bm) by = bm[1].split(',').map(x => stripTick(x.trim())).filter(Boolean);

    return { measurement, agg, fields, alias, labels, by, range, limit };
  }

  /* DQL 指标语句 → PromQL */
  function toPromQL(src) {
    const s0 = String(src || '').trim();
    const ns = s0.match(/^([A-Za-z]{1,2})\s*::/);
    if (ns && !/^[Mm]$/.test(ns[1])) {
      return { ok: false, error: ns[1].toUpperCase() + ':: 不是指标查询，只有 M:: 指标 DQL 能转 PromQL（L:: 日志 / T:: 链路 / R:: RUM 等没有对应语法）' };
    }
    const p = parseDqlMetric(src);
    if (!p) {
      return { ok: false, error: '只支持 M:: 开头的指标 DQL，例如 M::`cpu`(avg(`usage_idle`)) BY `host`' };
    }
    const warnings = [];
    if (p.fields.length > 1) {
      warnings.push('DQL 含多个字段，PromQL 只能取第一个字段 ' + p.fields[0]);
    }
    const field = p.fields[0] || 'value';
    const metric = p.measurement + '_' + field;
    /* 记下原始边界，回环转换时还原 */
    metricNameCache[metric] = { measurement: p.measurement, field };
    const fn = DQL2PQL_FN[p.agg] || p.agg;
    const isRange = RANGE_FNS.indexOf(fn) >= 0;
    const win = p.range || '5m';

    const matchers = p.labels.map(l => l.k + l.op + JSON.stringify(l.v)).join(', ');
    const sel = metric + (matchers ? '{' + matchers + '}' : '');
    let expr;
    if (!p.agg) {
      /* M::`cpu`(`usage_idle`)：无聚合函数，PromQL 直接写指标选择器 */
      expr = sel;
      if (p.by.length) warnings.push('DQL 无聚合函数时 BY 不生效，PromQL 直接选指标即可，已忽略 BY ' + p.by.join(', '));
      if (p.range) warnings.push('无 rate 类函数时窗口 [' + p.range + '] 不生效，已忽略');
    } else if (isRange) {
      /* rate()/increase() 等是区间函数，PromQL 里 by 只能跟在聚合运算符后：
         rate(x[5m]) by (host) 非法，要写成 sum by (host) (rate(x[5m])) */
      const inner = fn + '(' + sel + '[' + win + '])';
      if (p.by.length) {
        expr = 'sum by (' + p.by.join(', ') + ') (' + inner + ')';
        warnings.push('PromQL 的 ' + fn + '() 不能直接跟 by，已改写为 sum by (...) 分组聚合（需要 avg/max 可自行替换）');
      } else {
        expr = inner;
      }
    } else {
      /* 聚合运算符 likewise 统一用前置 by 写法：avg by (host) (x)，兼容性最好 */
      if (p.by.length) {
        expr = fn + ' by (' + p.by.join(', ') + ') (' + sel + ')';
      } else {
        expr = fn + '(' + sel + ')';
      }
    }
    if (p.limit) warnings.push('PromQL 不支持 LIMIT，已去掉（可在 Grafana 面板里设置 Max data points）');
    if (p.alias) warnings.push('字段别名 ' + p.alias + ' 在 PromQL 里用不着，已忽略');
    if (p.labels.some(l => /IN/i.test(l.op))) warnings.push('IN 过滤条件无法直接等价为 PromQL matcher，请手工改成正则 =~');
    if (!p.fields.length) warnings.push('未解析到指标字段，已用 value 占位');
    return { ok: true, text: expr, warnings };
  }

  function parsePqlMatchers(raw) {
    const out = [];
    const re = /(`?[A-Za-z_][\w-]*`?)\s*(=|!=|=~|!~)\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(raw))) {
      out.push({ k: stripTick(m[1]), op: m[2], v: m[3] != null ? m[3] : m[4] });
    }
    return out;
  }

  /* PromQL → DQL 指标语句 */
  function toDQL(src) {
    let s = String(src || '').trim().replace(/\s+/g, ' ');
    if (!s) return { ok: false, error: '内容为空' };
    if (/^[A-Za-z]{1,2}\s*::/.test(s)) {
      return { ok: false, error: '这已经是 DQL 了，请点「转 PromQL」' };
    }
    const warnings = [];

    let agg = '';
    let by = [];
    let inner = s;

    /* 形态 A：sum by (host) ( rate(...) ) */
    let m = s.match(/^([A-Za-z_]\w*)\s+by\s*\(([^)]*)\)\s*\(([\s\S]+)\)$/i);
    if (m) {
      agg = m[1];
      by = m[2].split(',').map(x => stripTick(x)).filter(Boolean);
      inner = m[3];
    } else {
      /* 形态 B：sum ( rate(...) ) by (host) */
      m = s.match(/^([A-Za-z_]\w*)\s*\(([\s\S]+)\)\s*by\s*\(([^)]*)\)$/i);
      if (m) {
        agg = m[1];
        inner = m[2];
        by = m[3].split(',').map(x => stripTick(x)).filter(Boolean);
      }
    }

    /* 内层可能是 rate(...)，也可能是裸选择器 */
    let fn = '';
    const m2 = inner.match(/^([A-Za-z_]\w*)\s*\(([\s\S]+)\)$/);
    if (m2) {
      fn = m2[1];
      inner = m2[2];
    }
    inner = inner.trim();

    const sel = inner.match(/^([A-Za-z_:][\w:]*)\s*(?:\{([^}]*)\})?\s*(?:\[([^\]]+)\])?$/);
    if (!sel) {
      return { ok: false, error: '暂时只支持「聚合函数(指标{标签}[范围])」这类 PromQL 表达式' };
    }
    const metric = sel[1];
    const labels = parsePqlMatchers(sel[2] || '');
    const range = (sel[3] || '').trim();

    /* 内层函数（rate/increase...）优先：DQL 的聚合是单层的，外层 sum 组合无法直接表达 */
    let dqlFn = 'last';
    const innerFn = fn ? fn.toLowerCase() : '';
    const outerAgg = agg ? agg.toLowerCase() : '';
    if (innerFn && PQL2DQL_FN[innerFn]) {
      dqlFn = PQL2DQL_FN[innerFn];
      if (outerAgg) {
        warnings.push('PromQL 外层聚合 ' + agg + ' + 内层 ' + fn + ' 在 DQL 单层聚合里没有直接等价，已按 ' + fn + ' 转换；要再做 ' + agg + ' 请用观测云表达式查询');
      }
    } else if (outerAgg && PQL2DQL_FN[outerAgg]) {
      dqlFn = PQL2DQL_FN[outerAgg];
    } else if (outerAgg) {
      dqlFn = outerAgg;
    }
    if (!agg && !fn) warnings.push('未识别到聚合函数，默认用 last() 取最新值');
    if (innerFn && !PQL2DQL_FN[innerFn] && outerAgg) warnings.push('内层函数 ' + fn + ' 没有等价 DQL 函数，已忽略');

    /* 指标名拆成 指标集 + 指标：优先用 DQL→PromQL 时缓存的原始边界，否则按第一个下划线拆 */
    let measurement = metric;
    let field = 'value';
    const cached = metricNameCache[metric];
    if (cached) {
      measurement = cached.measurement;
      field = cached.field;
    } else {
      const us = metric.indexOf('_');
      if (us > 0) {
        measurement = metric.slice(0, us);
        field = metric.slice(us + 1);
        if (metric.indexOf('_', us + 1) > 0) {
          warnings.push('指标名 ' + metric + ' 含多个下划线，已按第一个拆成 ' + measurement + ' / ' + field + '；若实际是 ' + metric.slice(0, metric.lastIndexOf('_')) + ' / ' + metric.slice(metric.lastIndexOf('_') + 1) + ' 请手动改');
        }
      } else {
        warnings.push('指标名不含下划线，字段用 value 占位，请改成实际字段名');
      }
    }

    const tickedM = tick(measurement);
    const tickedF = tick(field);
    let out = 'M::' + tickedM + ':(' + dqlFn + '(' + tickedF + '))';
    if (labels.length) {
      out += ' { ' + labels.map(l => tick(l.k) + ' ' + l.op + " '" + l.v + "'").join(', ') + ' }';
    }
    if (range) out += ' [' + range + ']';
    if (by.length) out += ' BY ' + by.map(tick).join(', ');
    return { ok: true, text: out, warnings };
  }

  window.DQL = {
    tokenize, tokenizePQL, detectLang, highlightHTML, format,
    formatDQL, formatPQL, extractQuery, findScanBytes, validate,
    toPromQL, toDQL,
    KEYWORDS, FUNCTIONS, PQL_KEYWORDS, PQL_FUNCS
  };
})();
