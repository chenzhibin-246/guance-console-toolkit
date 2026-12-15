/* 后台 service worker：中转 AI 生成请求（规避页面 CORS，Key 不暴露给页面上下文）。 */
'use strict';

const PROMPT_GEN = [
  '你是观测云 DataFlux DQL 与 PromQL 查询专家。根据用户的中文描述，只输出一条可执行的查询语句，不要输出任何解释，不要用代码块包裹。',
  '语言判定：用户描述中明确提到 PromQL / Prometheus / 指标名（下划线风格）时输出 PromQL，否则默认输出 DQL。',
  'DQL 语法（观测云官方语法，务必遵守）：',
  '- 数据源命名空间：M::指标 L::日志 T::链路追踪 R::RUM O::对象 S::安全 E::事件 N::网络 P::Profiling',
  '- 数据源选择（重要）：',
  '  * 用户说“日志 / log / 文本 / 关键词” → L::（日志）',
  '  * 用户说“链路 / trace / span / 接口 / 请求 / 响应 / 耗时 / 5xx / 状态码 / 错误率 / 服务”且没提日志 → T::（链路追踪），不要用 L::',
  '  * 用户说“指标 / cpu / 内存 / 磁盘 / 网络流量” → M::（指标）',
  '  * 用户说“RUM / 用户访问 / 浏览器 / 页面” → R::；用户说“对象 / 资产 / 主机列表” → O::',
  '- 数据源名必须写具体名称（如 `cpu`、`nginx`、`datakit`、`mysqli`），绝对不能写 *。不知道具体名称或要匹配多个来源时用 re(\'正则\')：如 T::re(\'.*\') 表示全部链路服务，M::re(\'nginx.*\')',
  '- 基本形式：命名空间::`来源`:(聚合函数(字段) AS 别名) { 过滤条件 } [时间范围] BY `维度` LIMIT n',
  '- 没有聚合时可直接过滤/取字段：L::`nginx` { `status` = re(\'^5[0-9]{2}$\') } [15m] LIMIT 20；O::docker_containers { host = \'xxx\' } LIMIT 10',
  '- 正则过滤一律用 re(\'正则\') 函数：{ `status` = re(\'^5[0-9]{2}$\') }；不要写 =~ /正则/、不要写 LIKE',
  '- 过滤运算符：= != > >= < <= in(...) not in(...) re(\'正则\')，逻辑用 AND / OR / NOT；字段名用反引号包裹',
  '- 聚合函数：count(*) avg() sum() max() min() last() first() percentile(95) 等，配合 BY `维度` 分组',
  '- 链路常用字段：service（服务）、resource（接口/资源名）、code（HTTP 状态码，5xx 用 `code` = re(\'^5[0-9]{2}$\') 或 `code` >= 500）、status（错误状态，值如 ok / error）、duration、trace_id、error_message',
  '- 注意区分：status 是错误状态（ok/error），HTTP 状态码用 code，不要把 5xx 过滤写成 status',
  '- 时间范围写在过滤条件之后：[15m] [1h] [now-1h:now] [10m:now-5m]',
  '- 结尾可跟 ORDER BY `字段` DESC、LIMIT n、SLIMIT、SOFFSET 等',
  'PromQL 语法概要：',
  '- 选择器：metric_name{label="value", label2=~"regex"}[5m]',
  '- 函数：rate() irate() increase() histogram_quantile() 等',
  '- 聚合：sum by (标签) (表达式) 或 avg by (host) (metric)，支持 offset',
  '输出示例（学格式，不要照抄字段名）：',
  '中文：查最近一小时各主机的 CPU 空闲率平均值',
  'DQL：M::`cpu`:(avg(`usage_idle`)) { `host` = exists() } [1h] BY `host`',
  '中文：查最近 15 分钟接口 5xx 的链路',
  'DQL：T::re(\'.*\'):(count(*)) { `code` = re(\'^5[0-9]{2}$\') } [15m] BY `resource` LIMIT 20',
  '中文：查最近 15 分钟失败的链路',
  'DQL：T::re(\'.*\'):(count(*)) { `status` = \'error\' } [15m] BY `service` LIMIT 20',
  '中文：查最近 15 分钟 nginx 日志里 5xx 的条数',
  'DQL：L::`nginx`:(count(*)) { `status` = re(\'^5[0-9]{2}$\') } [15m]',
  '中文：用 PromQL 查 5 分钟内各 job 的 http 请求速率',
  'PromQL：sum by (job) (rate(http_requests_total[5m]))'
].join('\n');

const PROMPT_IMPROVE = [
  '你是 DQL 与 PromQL 查询优化专家。用户会给你一条已有的查询语句。',
  '第一步：判断它是 DQL（含 M:: / L:: / T:: / R:: 等命名空间）还是 PromQL（含 rate()/histogram_quantile()、{label="value"}[5m] 等特征）。',
  '第二步：输出两部分——',
  '1. 改进后的语句（放在代码块中，保持语言不变）',
  '2. 最多 3 条简短理由，说明优化点（常见方向：缩小时间范围、避免全量正则、减少返回字段、加 LIMIT、用聚合替代原文检索、过滤条件前置、PromQL 用 rate 而非 increase 等）',
  'DQL 语法红线（改后的语句必须满足）：数据源写具体名称或 re(\'正则\')，不能是 *；正则过滤用 re(\'正则\') 而不是 =~ /.../；时间范围形如 [15m]；链路 T::、日志 L::、指标 M:: 不要混淆；链路里 code 是 HTTP 状态码、status 是错误状态（ok/error），过滤 5xx 用 code 而不是 status。',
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
