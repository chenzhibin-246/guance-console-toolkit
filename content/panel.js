/* 浮动工作台面板：DQL 编辑器(高亮/格式化) + 历史 + AI 生成 + 统计 + 设置。 */
(function () {
  'use strict';
  if (window.__GCT_PANEL__) return;
  window.__GCT_PANEL__ = true;

  const Store = window.GCTStore;
  const DQL = window.DQL;
  const TABS = [
    ['work', '工作台'],
    ['history', '历史'],
    ['ai', 'AI 生成'],
    ['stats', '统计'],
    ['settings', '设置']
  ];
  const DEFAULT_SETTINGS = {
    panelEnabled: true,
    timingEnabled: true,
    autoHistory: true,
    aiBase: 'https://api.deepseek.com/v1',
    aiModel: 'deepseek-v4-pro',
    aiKey: '',
    pricePerGB: 0
  };

  let settings = Object.assign({}, DEFAULT_SETTINGS);
  let refs = { read: null, write: null };
  let nodes = {};
  let state = { history: [], stats: null, traces: [], lastQuery: '' };

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function today() { return new Date().toISOString().slice(0, 10); }
  function fmtTime(t) {
    const d = new Date(t);
    const p = n => String(n).padStart(2, '0');
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* ---------- 编辑器（textarea 透明叠加 + pre 高亮） ---------- */
  let hlTimer = 0;
  function showHL(on) {
    if (!nodes.editor) return;
    /* 空内容时不叠加高亮层，保证 placeholder 正常可见 */
    nodes.editor.classList.toggle('hl-on', !!on && nodes.input.value.length > 0);
  }
  function syncEditorScroll() {
    try {
      nodes.hl.scrollTop = nodes.input.scrollTop;
      nodes.hl.scrollLeft = nodes.input.scrollLeft;
    } catch (e) { /* ignore */ }
  }
  function refreshHL() {
    const v = nodes.input.value;
    try {
      nodes.hl.innerHTML = DQL.highlightHTML(v) + '\n';
    } catch (e) {
      nodes.hl.textContent = v + '\n';
    }
    /* 重建高亮层会让它的滚动位置归零/滞后，必须立刻对齐输入层 */
    syncEditorScroll();
    if (window.requestAnimationFrame) requestAnimationFrame(syncEditorScroll);
    updateSyntax();
  }
  /* DQL <-> PromQL 转换的临时提示（显示在语法检查那一行，5 秒后恢复语法状态） */
  let convTimer = 0;
  function showConv(msg, isErr) {
    if (!nodes.syntax) return;
    nodes.syntax.className = 'gct-syntax ' + (isErr ? 'gct-syntax-err' : 'gct-syntax-ok');
    nodes.syntax.textContent = isErr ? '转换失败：' + msg : '已转换 · ' + msg;
    clearTimeout(convTimer);
    convTimer = setTimeout(() => { updateSyntax(); }, 5000);
  }

  /* 输入/删除过程中显示原生 textarea 文字（绝对不会错位）；只有未聚焦时才叠加高亮 */
  function onEditorInput() {
    showHL(false);
    refreshHL();
    clearTimeout(hlTimer);
  }
  /* 实时语法检查：工作台下方一行状态，回填前也用它兜底 */
  function updateSyntax() {
    if (!nodes.syntax || !DQL.validate) return;
    const v = nodes.input.value.trim();
    if (!v) {
      nodes.syntax.className = 'gct-syntax';
      nodes.syntax.textContent = '';
      return;
    }
    const r = DQL.validate(v);
    if (r.ok) {
      const warn = (r.warnings && r.warnings.length) ? '（提示：' + r.warnings.join('；') + '）' : '';
      nodes.syntax.className = 'gct-syntax gct-syntax-ok';
      nodes.syntax.textContent = '语法检查通过 · ' + (r.lang || 'DQL') + warn;
    } else {
      nodes.syntax.className = 'gct-syntax gct-syntax-err';
      nodes.syntax.textContent = '语法错误：' + r.errors.join('；');
    }
  }
  function syncScroll() {
    nodes.hl.scrollTop = nodes.input.scrollTop;
    nodes.hl.scrollLeft = nodes.input.scrollLeft;
  }
  function setEditor(v) {
    nodes.input.value = v;
    clearTimeout(hlTimer);
    refreshHL();
    showHL(true);
  }

  /* ---------- 历史 ---------- */
  async function pushHistory(q, duration) {
    if (!q || !q.trim()) return;
    /* 元数据类查询（加载指标列表等）不进历史，避免刷屏 */
    if (/^\s*SHOW_[A-Z_]+\s*\(/i.test(q)) return;
    /* 接口请求体 / JSON 片段不进历史 */
    if (/^\s*[\[{]/.test(q)) return;
    if (/"[A-Za-z_]+"\s*:/.test(q)) return;
    state.history = await Store.unshiftCap(
      'history',
      { t: Date.now(), q: q.trim(), d: duration || 0 },
      200,
      (a, b) => a.q === b.q
    );
    renderHistory();
  }
  function renderHistory(filter) {
    const box = nodes.historyList;
    box.innerHTML = '';
    const kw = (filter || '').toLowerCase();
    /* 过滤掉历史里残留的请求体 JSON（旧版本写入的脏数据） */
    const list = state.history
      .filter(h => !/^\s*[\[{]/.test(h.q) && !/"[A-Za-z_]+"\s*:/.test(h.q))
      .filter(h => !kw || h.q.toLowerCase().includes(kw));
    if (!list.length) {
      box.appendChild(el('div', 'gct-empty', '暂无历史。在控制台执行查询后自动收集，或在工作台手动保存。'));
      return;
    }
    for (const h of list.slice(0, 60)) {
      const item = el('div', 'gct-item');
      const lang = DQL.detectLang(h.q);
      const tag = lang ? '[' + lang + '] ' : (/^[A-Za-z_]+\s*\(/.test(h.q) ? '[指标] ' : '');
      const meta = el('div', 'gct-item-meta',
        tag + fmtTime(h.t) + (h.d ? ' · ' + h.d + 'ms' : ''));
      const q = el('div', 'gct-item-q', h.q.length > 120 ? h.q.slice(0, 120) + ' …' : h.q);
      q.title = h.q;
      const acts = el('div', 'gct-item-acts');
      const btnLoad = el('button', 'gct-btn gct-btn-mini', '载入');
      btnLoad.onclick = () => { setEditor(h.q); switchTab('work'); };
      acts.appendChild(btnLoad);
      item.appendChild(meta);
      item.appendChild(q);
      item.appendChild(acts);
      box.appendChild(item);
    }
  }

  /* ---------- 统计 / 成本透视 ---------- */
  function freshStats() {
    return { date: today(), count: 0, totalMs: 0, lastMs: 0, scanBytes: 0 };
  }
  async function onTiming(info) {
    if (!settings.timingEnabled) return;
    if (info.query) state.lastQuery = info.query;
    if (!state.stats || state.stats.date !== today()) state.stats = freshStats();
    state.stats.count += 1;
    state.stats.totalMs += info.duration || 0;
    state.stats.lastMs = info.duration || 0;
    if (info.scan) state.stats.scanBytes += info.scan;
    await Store.set('stats', state.stats);
    renderStats();
    if (settings.autoHistory && info.query) pushHistory(info.query, info.duration);
  }
  function renderStats() {
    const s = state.stats || freshStats();
    const avg = s.count ? Math.round(s.totalMs / s.count) : 0;
    const scanMB = s.scanBytes ? (s.scanBytes / 1024 / 1024) : 0;
    const cost = (settings.pricePerGB > 0 && scanMB > 0)
      ? '¥' + (scanMB / 1024 * settings.pricePerGB).toFixed(4)
      : '—（在设置里填写单价并确保接口返回扫描量）';
    nodes.statsBox.innerHTML = '';
    const rows = [
      ['今日查询次数', String(s.count)],
      ['最近一次耗时', s.lastMs ? s.lastMs + ' ms' : '—'],
      ['今日平均耗时', avg ? avg + ' ms' : '—'],
      ['今日估算扫描量', scanMB ? scanMB.toFixed(2) + ' MB' : '—'],
      ['今日估算费用', cost]
    ];
    for (const [k, v] of rows) {
      const r = el('div', 'gct-stat-row');
      r.appendChild(el('span', 'gct-stat-k', k));
      r.appendChild(el('span', 'gct-stat-v', v));
      nodes.statsBox.appendChild(r);
    }
    nodes.statsBox.appendChild(el('div', 'gct-tip',
      '说明：耗时通过页面请求计时获得；扫描量依赖接口返回字段，未返回时显示 —。'));
  }

  /* 注入状态：MAIN world 无法直接读，用它写在 <html> 上的标记判断 */
  function renderInjectStatus() {
    if (!nodes.injectStatus) return;
    const v = document.documentElement.getAttribute('data-gct-main');
    if (v === '1') {
      nodes.injectStatus.textContent = '注入状态：正常，页面请求可被计时。';
      nodes.injectStatus.style.color = '#15803d';
      return;
    }
    if (v === 'isolated') {
      nodes.injectStatus.textContent = '注入状态：脚本跑在了隔离环境（hook 不到页面请求）。请确认 Chrome ≥ 111，并在 chrome://extensions 重新加载扩展后刷新本页。';
    } else {
      nodes.injectStatus.textContent = '注入状态：未生效 —— 去 chrome://extensions 点这个扩展的刷新按钮，再按 F5 重新加载本页。';
    }
    nodes.injectStatus.style.color = '#b91c1c';
  }

  /* ---------- 请求诊断 ---------- */
  function renderTraces() {
    if (!nodes.traceBox) return;
    const box = nodes.traceBox;
    box.innerHTML = '';
    if (!state.traces.length) {
      box.appendChild(el('div', 'gct-tip',
        '还没有捕获到任何请求。请在这个页面重新执行一次查询；若仍为空，说明查询可能走 WebSocket/SSE，或页面把查询放在 iframe 里执行。'));
      return;
    }
    for (const t of state.traces.slice(0, 20)) {
      const row = el('div', 'gct-trace' + (t.hit ? ' gct-trace-hit' : ''));
      const line = el('div', 'gct-trace-line');
      line.appendChild(el('span', 'gct-trace-tag', t.hit ? '已计入' : '未计入'));
      line.appendChild(el('span', 'gct-trace-meta',
        (t.method || 'GET') + ' · ' + (t.duration ? t.duration + 'ms' : '—') + (t.status ? ' · ' + t.status : '')));
      const btn = el('button', 'gct-btn gct-btn-mini', '复制URL');
      btn.onclick = async () => {
        try { await navigator.clipboard.writeText(t.url); btn.textContent = '已复制 ✓'; }
        catch (e) { btn.textContent = '复制失败'; }
        setTimeout(() => { btn.textContent = '复制URL'; }, 1200);
      };
      line.appendChild(btn);
      row.appendChild(line);
      const u = el('div', 'gct-trace-url', t.url);
      u.title = t.url;
      row.appendChild(u);
      if (t.q) {
        const qEl = el('div', 'gct-trace-q', t.q);
        qEl.title = t.q;
        row.appendChild(qEl);
      }
      if (t.note) row.appendChild(el('div', 'gct-trace-note', t.note));
      box.appendChild(row);
    }
  }

  /* ---------- AI 生成 / 优化 ---------- */
  function extractStmt(text) {
    const m = String(text || '').match(/```[a-zA-Z]*\n?([\s\S]*?)```/);
    return (m ? m[1] : text || '').trim();
  }

  /* mode: 'gen'（中文描述→语句） | 'improve'（优化工作台当前语句） */
  async function runAI(mode) {
    const isGen = mode !== 'improve';
    const input = isGen ? nodes.aiDesc.value.trim() : nodes.input.value.trim();
    /* gen 用 AI 页的状态行；improve 就地在工作台提示，不跳页 */
    const say = (msg, err) => { if (isGen) nodes.aiStatus.textContent = msg; else showConv(msg, !!err); };

    if (!input) {
      say(isGen ? '请先输入中文描述。' : '工作台是空的，请先写入或读取一条要优化的语句', !isGen);
      return;
    }
    if (!settings.aiKey) {
      say('请先在「设置」里填写 AI 接口 Key（支持 OpenAI 兼容接口，如 DeepSeek/通义）。', !isGen);
      return;
    }
    const isExtRuntime = (typeof chrome !== 'undefined') && !!(chrome.runtime && chrome.runtime.id);
    if (!isExtRuntime) {
      say('Demo 模式无法发起请求，请以扩展方式加载后使用。', !isGen);
      return;
    }

    if (isGen) {
      nodes.aiBtn.disabled = true;
      nodes.aiStatus.textContent = '生成中…';
    } else {
      if (nodes.optBox) nodes.optBox.style.display = 'none';
      if (nodes.optBtn) { nodes.optBtn.disabled = true; nodes.optBtn.textContent = '优化中…'; }
      showConv('AI 分析中…稍候', false);
    }

    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'GCT_AI',
        payload: {
          baseUrl: settings.aiBase,
          apiKey: settings.aiKey,
          model: settings.aiModel,
          prompt: input,
          mode: isGen ? 'gen' : 'improve'
        }
      });
      if (resp && resp.ok) {
        const raw = (resp.text || '').trim();
        const stmt = extractStmt(raw);
        if (isGen) {
          nodes.aiOut.textContent = raw;
          nodes.aiOutWrap.style.display = raw ? '' : 'none';
          if (stmt) {
            /* 生成后先过本地语法校验，有问题直接提示（工作台语法行同步变红字） */
            const chk = DQL.validate ? DQL.validate(stmt) : { ok: true, errors: [] };
            setEditor(stmt);
            nodes.aiStatus.textContent = chk.ok
              ? '已生成并填入工作台（自动识别 DQL/PromQL），可编辑后回填。'
              : '生成的语句未通过语法校验：' + chk.errors.join('；') + '（已填入工作台，按提示修改后再回填）';
            switchTab('work');
          } else {
            nodes.aiStatus.textContent = '模型返回为空，请换个描述再试。';
          }
        } else {
          /* AI 优化：结果就地显示在工作台下方，不跳转到 AI 生成页 */
          if (raw) {
            nodes.optOut.textContent = raw;
            nodes.optBox.style.display = '';
            pushHistory(input, 0);
            showConv(stmt ? '优化完成，确认后点「替换到工作台」' : '返回内容里没识别到语句，请看下方建议', false);
          } else {
            showConv('模型返回为空，请再试一次', true);
          }
        }
      } else {
        say('请求失败：' + ((resp && resp.error) || '未知错误'), !isGen);
      }
    } catch (e) {
      const msg = String((e && e.message) || e || '');
      if (/Extension context invalidated|message port closed|Receiving end does not exist/i.test(msg)) {
        say('扩展已更新，本页脚本已失效：请按 F5 刷新页面后重试。', !isGen);
        showInvalidBanner();
      } else {
        say('请求失败：' + msg, !isGen);
      }
    }
    if (isGen) {
      nodes.aiBtn.disabled = false;
    } else if (nodes.optBtn) {
      nodes.optBtn.disabled = false;
      nodes.optBtn.textContent = 'AI 优化';
    }
  }

  /* ---------- 设置 ---------- */
  const EYE_OPEN = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-7 0-11-7-11-7a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 5c7 0 11 7 11 7a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

  function renderSettings() {
    const box = nodes.settingsBox;
    box.innerHTML = '';
    function field(label, key, type, ph) {
      const row = el('label', 'gct-field');
      row.appendChild(el('span', 'gct-field-k', label));
      const inp = el('input', 'gct-field-v');
      inp.type = type || 'text';
      if (type === 'checkbox') inp.checked = !!settings[key];
      else inp.value = settings[key];
      if (ph) inp.placeholder = ph;
      inp.dataset.key = key;
      row.appendChild(inp);
      /* 密码框：小眼睛切换明文/密文，方便粘贴后核对 Key 是否正确 */
      if (type === 'password') {
        const eye = el('button', 'gct-eye');
        eye.type = 'button';
        eye.title = '显示 API Key';
        eye.setAttribute('aria-label', '显示或隐藏 API Key');
        eye.setAttribute('aria-pressed', 'false');
        eye.innerHTML = EYE_OPEN;
        eye.onclick = (e) => {
          e.preventDefault();
          const show = inp.type === 'password';
          inp.type = show ? 'text' : 'password';
          eye.innerHTML = show ? EYE_OFF : EYE_OPEN;
          eye.title = show ? '隐藏 API Key' : '显示 API Key';
          eye.setAttribute('aria-pressed', show ? 'true' : 'false');
        };
        row.appendChild(eye);
      }
      return row;
    }
    box.appendChild(field('启用浮动面板', 'panelEnabled', 'checkbox'));
    box.appendChild(field('查询耗时统计', 'timingEnabled', 'checkbox'));
    box.appendChild(field('自动收集历史', 'autoHistory', 'checkbox'));
    box.appendChild(field('AI Base URL', 'aiBase', 'text', 'https://api.deepseek.com/v1'));
    box.appendChild(field('AI 模型', 'aiModel', 'text', '如 deepseek-v4-pro（区分大小写）'));
    box.appendChild(field('AI API Key', 'aiKey', 'password', 'sk-...'));
    box.appendChild(field('日志单价(¥/GB)', 'pricePerGB', 'number', '0 表示不估算'));
    const save = el('button', 'gct-btn gct-btn-primary', '保存设置');
    save.onclick = async () => {
      /* 扩展已重载而页面未刷新时，storage 已失效：不能再假装保存成功 */
      if (Store.isInvalidated && Store.isInvalidated()) {
        showInvalidBanner();
        save.textContent = '扩展已更新，请先按 F5 再保存';
        setTimeout(() => { save.textContent = '保存设置'; }, 2200);
        return;
      }
      box.querySelectorAll('input').forEach(inp => {
        const k = inp.dataset.key;
        if (!k) return;
        if (inp.type === 'checkbox') settings[k] = inp.checked;
        else if (inp.type === 'number') settings[k] = parseFloat(inp.value) || 0;
        else settings[k] = inp.value.trim();
      });
      await Store.set('settings', settings);
      if (Store.isInvalidated && Store.isInvalidated()) {
        showInvalidBanner();
        save.textContent = '未写入扩展存储，请 F5 后重存';
      } else {
        applySettings();
        save.textContent = '已保存 ✓';
      }
      setTimeout(() => { save.textContent = '保存设置'; }, 1800);
    };
    box.appendChild(save);
    box.appendChild(el('div', 'gct-tip',
      '模型名按服务商文档原样填、区分大小写（DeepSeek 当前为 deepseek-v4-pro / deepseek-flash，不要填成 DeepSeek-V4-Pro 这种版本号写法）。AI 生成使用你自带 Key 的 OpenAI 兼容接口，Key 只存在本机浏览器存储，请求由扩展后台直接发往你配置的服务商。'));
  }
  function applySettings() {
    if (nodes.launcher) nodes.launcher.style.display = settings.panelEnabled ? '' : 'none';
    if (!settings.panelEnabled) hidePanel();
  }

  /* ---------- 面板框架 ---------- */
  /* 扩展上下文失效（重载扩展但页面未刷新）时的明确提示 */
  function showInvalidBanner() {
    if (!nodes.panel || !nodes.body) return;
    if (nodes.panel.querySelector('.gct-warn-invalid')) return;
    const b = el('div', 'gct-warn gct-warn-invalid',
      '扩展已更新：本页仍在运行旧脚本，历史/统计无法写入。请按 F5 刷新页面。');
    nodes.panel.insertBefore(b, nodes.body);
  }

  function switchTab(name) {
    nodes.panel.dataset.tab = name;
    nodes.tabbar.querySelectorAll('button').forEach(b => {
      b.classList.toggle('gct-tab-on', b.dataset.tab === name);
    });
    nodes.body.querySelectorAll('.gct-page').forEach(p => {
      p.style.display = p.dataset.page === name ? '' : 'none';
    });
    if (name === 'stats') {
      renderInjectStatus();
      renderTraces();
    }
  }
  function showPanel() { nodes.panel.style.display = ''; }
  function hidePanel() { nodes.panel.style.display = 'none'; }
  function togglePanel() {
    nodes.panel.style.display = nodes.panel.style.display === 'none' ? '' : 'none';
  }

  function makeDraggable(handle, target) {
    let sx = 0, sy = 0, ox = 0, oy = 0, on = false;
    handle.addEventListener('mousedown', e => {
      if (e.target.closest('button')) return;
      on = true; sx = e.clientX; sy = e.clientY;
      const r = target.getBoundingClientRect();
      ox = r.left; oy = r.top;
      target.style.right = 'auto';
      target.style.bottom = 'auto';
      target.style.left = ox + 'px';
      target.style.top = oy + 'px';
      e.preventDefault();
    });
    window.addEventListener('mousemove', e => {
      if (!on) return;
      target.style.left = (ox + e.clientX - sx) + 'px';
      target.style.top = (oy + e.clientY - sy) + 'px';
    });
    window.addEventListener('mouseup', () => { on = false; });
  }

  function buildUI() {
    /* 启动按钮 */
    nodes.launcher = el('button', 'gct-launcher', 'DQL');
    nodes.launcher.title = '观测云控制台助手 (Ctrl/⌘+Shift+K)';
    nodes.launcher.onclick = togglePanel;
    document.documentElement.appendChild(nodes.launcher);

    /* 面板 */
    nodes.panel = el('div', 'gct-panel');
    nodes.panel.style.display = 'none';

    const header = el('div', 'gct-head');
    header.appendChild(el('span', 'gct-title', '观测云控制台助手'));
    header.appendChild(el('span', 'gct-ver', 'v' + (window.GCT_VERSION || '0.3.1')));
    const btnClose = el('button', 'gct-close', '×');
    btnClose.onclick = hidePanel;
    header.appendChild(btnClose);
    nodes.panel.appendChild(header);

    nodes.tabbar = el('div', 'gct-tabs');
    for (const [key, label] of TABS) {
      const b = el('button', 'gct-tab', label);
      b.dataset.tab = key;
      b.onclick = () => switchTab(key);
      nodes.tabbar.appendChild(b);
    }
    nodes.panel.appendChild(nodes.tabbar);

    nodes.body = el('div', 'gct-body');
    nodes.panel.appendChild(nodes.body);

    /* 工作台页 */
    const pageWork = el('div', 'gct-page');
    pageWork.dataset.page = 'work';
    const editor = el('div', 'gct-editor');
    nodes.editor = editor;
    nodes.hl = el('pre', 'gct-hl');
    nodes.input = el('textarea', 'gct-input');
    nodes.input.spellcheck = false;
    nodes.input.placeholder = '在这里编写 / 粘贴 DQL，例如：\nM::`cpu` (`usage_idle` AS `idle`) BY `host` LIMIT 10';
    editor.appendChild(nodes.hl);
    editor.appendChild(nodes.input);
    pageWork.appendChild(editor);
    nodes.syntax = el('div', 'gct-syntax', '');
    pageWork.appendChild(nodes.syntax);

    /* AI 优化结果（就地显示在工作台下方，不跳转到 AI 生成页） */
    nodes.optBox = el('div', 'gct-opt-box');
    nodes.optBox.style.display = 'none';
    nodes.optBox.appendChild(el('div', 'gct-opt-title', 'AI 优化建议'));
    nodes.optOut = el('pre', 'gct-opt-out');
    nodes.optBox.appendChild(nodes.optOut);
    const optActs = el('div', 'gct-toolbar');
    const bOptApply = el('button', 'gct-btn gct-btn-primary', '替换到工作台');
    bOptApply.onclick = () => {
      const stmt = extractStmt(nodes.optOut.textContent);
      if (!stmt) return;
      setEditor(stmt);
      nodes.optBox.style.display = 'none';
      showConv('已替换为优化后的语句', false);
    };
    const bOptCopy = el('button', 'gct-btn', '复制');
    bOptCopy.onclick = async () => {
      try { await navigator.clipboard.writeText(nodes.optOut.textContent); bOptCopy.textContent = '已复制 ✓'; }
      catch (e) { bOptCopy.textContent = '复制失败'; }
      setTimeout(() => { bOptCopy.textContent = '复制'; }, 1200);
    };
    const bOptClose = el('button', 'gct-btn', '关闭');
    bOptClose.onclick = () => { nodes.optBox.style.display = 'none'; };
    optActs.appendChild(bOptApply);
    optActs.appendChild(bOptCopy);
    optActs.appendChild(bOptClose);
    nodes.optBox.appendChild(optActs);
    pageWork.appendChild(nodes.optBox);

    nodes.input.addEventListener('input', onEditorInput);
    nodes.input.addEventListener('focus', () => showHL(false));
    nodes.input.addEventListener('blur', () => { refreshHL(); syncEditorScroll(); showHL(true); });
    nodes.input.addEventListener('scroll', syncScroll);
    nodes.input.addEventListener('keydown', e => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const ta = e.target, s = ta.selectionStart;
        ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(ta.selectionEnd);
        ta.selectionStart = ta.selectionEnd = s + 2;
        refreshHL();
      }
    });

    const bar = el('div', 'gct-toolbar');
    const bFmt = el('button', 'gct-btn', '格式化');
    bFmt.onclick = () => setEditor(DQL.format(nodes.input.value));
    const bCopy = el('button', 'gct-btn', '复制');
    bCopy.onclick = async () => {
      try { await navigator.clipboard.writeText(nodes.input.value); bCopy.textContent = '已复制 ✓'; }
      catch (e) { nodes.input.select(); document.execCommand('copy'); bCopy.textContent = '已复制 ✓'; }
      setTimeout(() => { bCopy.textContent = '复制'; }, 1200);
    };
    const bRead = el('button', 'gct-btn', '读取控制台');
    bRead.onclick = () => {
      if (!refs.read) return;
      let v = (refs.read() || '').trim();
      let fromReq = false;
      /* 可视化模式没有 DQL 文本编辑器：读不到（或读到的不是语句）就回退到最近一次实际执行的查询 */
      const looksStmt = v && (/[A-Za-z]{1,2}::/.test(v) || /^[A-Za-z_]+\s*\(/.test(v));
      if (!looksStmt && state.lastQuery) {
        v = state.lastQuery;
        fromReq = true;
      }
      if (!v) {
        bRead.textContent = '没读到内容';
        setTimeout(() => { bRead.textContent = '读取控制台'; }, 1600);
        return;
      }
      setEditor(v);
      bRead.textContent = fromReq ? '已取最近查询 ✓' : '已读取 ✓';
      setTimeout(() => { bRead.textContent = '读取控制台'; }, 1400);
    };
    const bWrite = el('button', 'gct-btn gct-btn-primary', '回填到控制台');
    bWrite.onclick = () => {
      const v = nodes.input.value.trim();
      if (!v) {
        bWrite.textContent = '工作台为空';
        setTimeout(() => { bWrite.textContent = '回填到控制台'; }, 1400);
        return;
      }
      /* 回填前先校验，避免把请求体 / 半截语句写进控制台 */
      const chk = DQL.validate ? DQL.validate(v) : { ok: true };
      if (!chk.ok) {
        updateSyntax();
        switchTab('work');
        bWrite.textContent = '语法错误，未回填';
        setTimeout(() => { bWrite.textContent = '回填到控制台'; }, 1800);
        return;
      }
      if (refs.write) {
        refs.write(v);
        pushHistory(v, 0);
        bWrite.textContent = '已回填 ✓';
        setTimeout(() => { bWrite.textContent = '回填到控制台'; }, 1200);
      }
    };
    const bOpt = el('button', 'gct-btn', 'AI 优化');
    bOpt.title = '让 AI 分析并改进工作台里现有的 DQL / PromQL 语句（结果显示在工作台下方）';
    bOpt.onclick = () => runAI('improve');
    nodes.optBtn = bOpt;

    /* DQL <-> PromQL 互转 */
    const bToPql = el('button', 'gct-btn', '转 PromQL');
    bToPql.title = '把工作台里的 DQL 指标语句转换成 PromQL';
    bToPql.onclick = () => {
      const v = nodes.input.value.trim();
      if (!v) { showConv('工作台为空', true); return; }
      const r = DQL.toPromQL(v);
      if (!r.ok) { showConv(r.error, true); return; }
      setEditor(r.text);
      bToPql.textContent = '已转换 ✓';
      setTimeout(() => { bToPql.textContent = '转 PromQL'; }, 1200);
      showConv('DQL → PromQL' + (r.warnings.length ? '（' + r.warnings.join('；') + '）' : ''), false);
    };
    const bToDql = el('button', 'gct-btn', '转 DQL');
    bToDql.title = '把工作台里的 PromQL 转换成 DQL 指标语句';
    bToDql.onclick = () => {
      const v = nodes.input.value.trim();
      if (!v) { showConv('工作台为空', true); return; }
      const r = DQL.toDQL(v);
      if (!r.ok) { showConv(r.error, true); return; }
      setEditor(r.text);
      bToDql.textContent = '已转换 ✓';
      setTimeout(() => { bToDql.textContent = '转 DQL'; }, 1200);
      showConv('PromQL → DQL' + (r.warnings.length ? '（' + r.warnings.join('；') + '）' : ''), false);
    };
    for (const b of [bFmt, bCopy, bRead, bWrite, bOpt, bToPql, bToDql]) bar.appendChild(b);
    pageWork.appendChild(bar);
    nodes.body.appendChild(pageWork);

    /* 历史页 */
    const pageHis = el('div', 'gct-page');
    pageHis.dataset.page = 'history';
    const hisBar = el('div', 'gct-toolbar');
    const search = el('input', 'gct-search');
    search.placeholder = '搜索历史…';
    search.oninput = () => renderHistory(search.value);
    const bClear = el('button', 'gct-btn gct-btn-danger', '清空');
    bClear.onclick = async () => {
      if (!window.confirm('清空全部查询历史？')) return;
      state.history = [];
      await Store.set('history', []);
      renderHistory();
    };
    hisBar.appendChild(search);
    hisBar.appendChild(bClear);
    pageHis.appendChild(hisBar);
    nodes.historyList = el('div', 'gct-list');
    pageHis.appendChild(nodes.historyList);
    nodes.body.appendChild(pageHis);

    /* AI 页 */
    const pageAI = el('div', 'gct-page');
    pageAI.dataset.page = 'ai';
    pageAI.appendChild(el('div', 'gct-tip',
      '用中文描述你想查什么，自动生成 DQL / PromQL（描述里提到 PromQL 即生成 PromQL）。想改进已有语句，用工作台里的「AI 优化」。'));
    nodes.aiDesc = el('textarea', 'gct-ai-desc');
    nodes.aiDesc.placeholder = '例如：查最近一小时状态码是 5xx 最多的 10 个接口';
    pageAI.appendChild(nodes.aiDesc);
    nodes.aiBtn = el('button', 'gct-btn gct-btn-primary', '生成语句');
    nodes.aiBtn.onclick = () => runAI('gen');
    pageAI.appendChild(nodes.aiBtn);
    nodes.aiStatus = el('div', 'gct-tip');
    pageAI.appendChild(nodes.aiStatus);
    nodes.aiOutWrap = el('div', 'gct-ai-out-wrap');
    nodes.aiOutWrap.style.display = 'none';
    nodes.aiOut = el('pre', 'gct-ai-out');
    const aiActs = el('div', 'gct-toolbar');
    const bApply = el('button', 'gct-btn gct-btn-primary', '填入工作台');
    bApply.onclick = () => {
      const stmt = extractStmt(nodes.aiOut.textContent);
      if (stmt) { setEditor(stmt); switchTab('work'); }
    };
    const bCopyAI = el('button', 'gct-btn', '复制');
    bCopyAI.onclick = async () => {
      try { await navigator.clipboard.writeText(nodes.aiOut.textContent); bCopyAI.textContent = '已复制 ✓'; }
      catch (e) { bCopyAI.textContent = '复制失败'; }
      setTimeout(() => { bCopyAI.textContent = '复制'; }, 1200);
    };
    aiActs.appendChild(bApply);
    aiActs.appendChild(bCopyAI);
    nodes.aiOutWrap.appendChild(nodes.aiOut);
    nodes.aiOutWrap.appendChild(aiActs);
    pageAI.appendChild(nodes.aiOutWrap);
    nodes.body.appendChild(pageAI);

    /* 统计页 */
    const pageStats = el('div', 'gct-page');
    pageStats.dataset.page = 'stats';
    nodes.statsBox = el('div', 'gct-stats');
    pageStats.appendChild(nodes.statsBox);

    const traceHead = el('div', 'gct-subhead');
    traceHead.appendChild(el('span', 'gct-subhead-t', '最近请求（诊断）'));
    const bReset = el('button', 'gct-btn gct-btn-mini', '重置今日统计');
    bReset.onclick = async () => {
      state.stats = freshStats();
      await Store.set('stats', state.stats);
      renderStats();
    };
    traceHead.appendChild(bReset);
    pageStats.appendChild(traceHead);

    nodes.injectStatus = el('div', 'gct-tip', '注入状态：检测中…');
    pageStats.appendChild(nodes.injectStatus);
    nodes.traceBox = el('div', 'gct-traces');
    pageStats.appendChild(nodes.traceBox);
    pageStats.appendChild(el('div', 'gct-tip',
      '「已计入」才进上面的统计。「未计入」也列在这里，用来核对接口地址——把未计入里那条查询请求的 URL 复制出来就能校准匹配规则。列表为空说明查询走 WebSocket/SSE，或脚本没注入。'));

    nodes.body.appendChild(pageStats);

    /* 设置页 */
    const pageSet = el('div', 'gct-page');
    pageSet.dataset.page = 'settings';
    nodes.settingsBox = el('div', 'gct-settings');
    pageSet.appendChild(nodes.settingsBox);
    nodes.body.appendChild(pageSet);

    document.documentElement.appendChild(nodes.panel);
    makeDraggable(header, nodes.panel);
    switchTab('work');
  }

  /* ---------- 对外挂载 ---------- */
  async function mount(opts) {
    refs.read = opts.read;
    refs.write = opts.write;
    settings = Object.assign({}, DEFAULT_SETTINGS, await Store.get('settings', {}));
    state.history = await Store.get('history', []);
    state.stats = await Store.get('stats', freshStats());
    buildUI();
    refreshHL();
    showHL(true);
    renderHistory();
    renderStats();
    renderSettings();
    applySettings();

    Store.onChanged(ch => {
      if (ch.settings) {
        settings = Object.assign({}, DEFAULT_SETTINGS, ch.settings);
        applySettings();
        renderSettings();
      }
    });

    /* 扩展被重载后，旧页面的脚本会失去 chrome API 上下文 —— 明确提示而不是抛错 */
    if (Store.onInvalidated) Store.onInvalidated(showInvalidBanner);
    if (Store.isInvalidated && Store.isInvalidated()) showInvalidBanner();

    /* 接收 MAIN world 注入脚本发来的查询计时 / 诊断 */
    window.addEventListener('message', e => {
      const d = e.data;
      if (!d || d.source !== 'GCT') return;
      if (d.type === 'TIMING') { onTiming(d); return; }
      if (d.type === 'TRACE') {
        state.traces.unshift(d);
        if (state.traces.length > 30) state.traces.length = 30;
        if (nodes.panel && nodes.panel.dataset.tab === 'stats') renderTraces();
        return;
      }
      if (d.type === 'READY') {
        renderInjectStatus();
      }
    });

    /* 快捷键 Ctrl/⌘ + Shift + K */
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (settings.panelEnabled) togglePanel();
      }
    });
  }

  window.GCT = { mount };
})();
