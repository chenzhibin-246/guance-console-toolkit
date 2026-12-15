/* 后台 service worker：中转 AI 生成请求（规避页面 CORS，Key 不暴露给页面上下文）。 */
'use strict';

const PROMPT_GEN = [
  '你是查询语句专家，精通 DQL（观测云 DataFlux 查询语言）和 PromQL。根据用户的中文描述，只输出一条可执行的查询语句，不要输出任何解释、不要用代码块包裹。',
  '语言判定：用户描述中明确提到 PromQL / Prometheus / 指标名（下划线风格）时输出 PromQL，否则默认输出 DQL。',
  'DQL 语法概要：',
  '- 命名空间：M::指标 L::日志 T::链路追踪 R::用户访问 O::对象 S::安全巡检',
  '- 基本形式：命名空间::`指标或来源`(`字段1` AS `别名`, ...) { 过滤条件 } [时间范围] BY `维度` LIMIT n',
  '- 过滤条件：{ `host` = \'web01\' AND `status` != \'ok\' }，支持 = != > >= < <= =~(正则) !~ IN(...) NOT',
  '- 时间范围：[1h] [now-1h:now] [10m:now-5m] [1d]',
  '- 聚合函数：count() sum() avg() max() min() last() percentile(95) 等，配合 BY `维度` 分组',
  '- 其他子句：WITH、ROLLUP、ORDER BY `字段` DESC、OFFSET、SLIMIT、SOFFSET',
  'PromQL 语法概要：',
  '- 选择器：metric_name{label="value", label2=~"regex"}[5m]',
  '- 函数：rate() irate() increase() histogram_quantile() 等',
  '- 聚合：sum by (`维度`) (表达式)，支持 and/or/unless、offset 5m',
  '示例：',
  '中文：查最近一小时各主机的 CPU 空闲率平均值',
  'DQL：M::`cpu` (avg(`usage_idle`)) [1h] BY `host`',
  '中文（明确提到 PromQL）：用 PromQL 查 5 分钟内 http 请求速率',
  'PromQL：rate(http_requests_total[5m])'
].join('\n');

const PROMPT_IMPROVE = [
  '你是 DQL 与 PromQL 查询优化专家。用户会给你一条已有的查询语句。',
  '第一步：判断它是 DQL（含 M:: / L:: / T:: / R:: 等命名空间）还是 PromQL（含 rate()/histogram_quantile()、{label="value"}[5m] 等特征）。',
  '第二步：输出两部分——',
  '1. 改进后的语句（放在代码块中，保持语言不变）',
  '2. 最多 3 条简短理由，说明优化点（常见方向：缩小时间范围、避免全量正则、减少返回字段、加 LIMIT、用聚合替代原文检索、过滤条件前置、PromQL 用 rate 而非 increase 等）',
  '如果原语句已经很好，直接说明并原样返回。'
].join('\n');

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'GCT_AI') return false;
  (async () => {
    try {
      const { baseUrl, apiKey, model, prompt, mode } = msg.payload || {};
      if (!baseUrl || !apiKey || !model) throw new Error('AI 配置不完整，请先在设置里填写 Base URL / 模型 / Key');
      const sysPrompt = mode === 'improve' ? PROMPT_IMPROVE : PROMPT_GEN;
      const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + apiKey
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: prompt }
          ]
        })
      });
      if (!r.ok) {
        const t = await r.text();
        let detail = t.slice(0, 300);
        try {
          const ej = JSON.parse(t);
          const em = ej && ej.error && (ej.error.message || ej.error);
          if (em) detail = String(em).slice(0, 300);
        } catch (e2) { /* 不是 JSON，保留原文 */ }
        /* 模型名不支持：直接告诉用户该填什么（常见于大小写填错，如 DeepSeek-V4-Pro vs deepseek-v4-pro） */
        const mm = /supported API model names are (.+?), but/i.exec(detail);
        if (mm) {
          const list = mm[1].split(',').map(x => x.trim()).filter(Boolean).join(' 或 ');
          throw new Error('模型名不对：你填的「' + model + '」不被支持。请到「设置」把「AI 模型」改成 ' + list + '（区分大小写，全小写）');
        }
        throw new Error('HTTP ' + r.status + '：' + detail);
      }
      const j = await r.json();
      const text = j && j.choices && j.choices[0] && j.choices[0].message
        ? j.choices[0].message.content : '';
      sendResponse({ ok: true, text });
    } catch (e) {
      sendResponse({ ok: false, error: String(e && e.message ? e.message : e) });
    }
  })();
  return true; /* 异步 sendResponse */
});
