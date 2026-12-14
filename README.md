# guance-console-toolkit

观测云 DQL 语法、PromQL 语法查询时的耗时统计和语法错误的排查工具。

一个 Manifest V3 的 Chrome 扩展：在不改动观测云前端的前提下，以「浮动工作台 + 一键回填」的方式增强控制台，支持 **DQL / PromQL 双语言**。

## 功能

| 功能 | 说明 |
| --- | --- |
| 语法高亮 / 格式化 | 自写词法分析器，自动识别 DQL 与 PromQL；关键字、函数、命名空间、时间范围分色；一键格式化 |
| 查询历史 + 片段库 | 拦截页面查询请求，自动收集语句并标注 `[DQL]` / `[PromQL]`；可搜索、载入、命名收藏 |
| 耗时 / 成本透视 | MAIN world 注入包装 `fetch` / `XHR`，统计今日查询次数、平均耗时、估算扫描量与费用 |
| AI 生成语句 | 中文描述 → DQL 或 PromQL，自带 OpenAI 兼容 Key（DeepSeek / 通义等），请求走后台中转 |
| AI 优化语句 | 把当前语句发给 AI，返回改进后的语句 + 最多 3 条理由，可用统计页耗时对比验证优化效果 |
| DQL ⇄ PromQL 互转 | 工作台「转 PromQL」「转 DQL」按钮：`M::measurement:(agg(field)) BY tags` 与 `agg(metric{labels}[range]) by (tags)` 双向转换；函数映射、过滤条件、分组、时间窗口都会带上，不等价的部分（如 LIMIT、外层聚合）给出提示 |

## 安装

1. `git clone` 本仓库；
2. 打开 `chrome://extensions`，开启右上角「开发者模式」；
3. 点「加载已解压的扩展程序」，选择本仓库目录；
4. 打开观测云控制台任意查看器页面，按 `Ctrl/⌘ + Shift + K`（或点右下角蓝色 DQL 按钮）呼出工作台。

> 仓库已附带 `icons/` 下的 3 个 PNG 图标，clone 后可零步骤加载。
> 想换图标：改 `tools/make_icons.py` 里的配色/形状后运行 `python3 tools/make_icons.py` 重新生成，再到 `chrome://extensions` 刷新扩展即可（脚本会在 `manifest.json` 缺少 `icons` 声明时自动补上）。

## 目录结构

```
manifest.json          Manifest V3 清单（需 Chrome 111+）
background.js          AI 请求中转（规避 CORS，Key 不暴露给页面）
content/dql.js         DQL + PromQL 词法分析 / 高亮 / 格式化 / 语言识别（纯函数）
content/store.js       存储适配层（chrome.storage.local / localStorage）
content/panel.js       浮动工作台：工作台、历史、片段、统计、AI 生成、设置
content/content.js     控制台输入框探测与读取/回填
content/styles.css     面板样式与语法配色
inject/main.js         MAIN world：包装 fetch/XHR 计时并提取请求体里的语句
popup/                 工具栏弹窗设置页
tools/make_icons.py    图标生成（纯标准库）
demo.html              模拟观测云控制台，离线体验全部功能
```

## 使用与验证

- **对接控制台**：控制台写一条查询 → 工作台点「读取控制台」，语句出现在编辑器且带颜色即成功；
- **耗时捕获**：切「统计」页执行一次查询，今日次数 +1、最近耗时更新。捕获只认请求 URL，与查询语言无关；
- **语句收集**：执行查询后看「历史」页；有耗时无语句说明请求体字段名不同，需校准 `inject/main.js` 的提取逻辑；
- **优化是否真的有效**：优化前执行一次记下耗时，换成优化后的语句再执行一次，对比统计页耗时。

### 抓不到时看「统计 → 最近请求（诊断）」

统计页顶部会显示 **注入状态**，下面是最近 20 条请求：`已计入` 的才进统计，`未计入` 的用来核对接口地址，每行都带语句片段和「复制URL」按钮。

- 注入状态显示「未生效」：去 `chrome://extensions` 点扩展的刷新按钮，再按 F5 重新加载页面（content script 只在页面加载时注入，改代码后必须刷新）；
- 列表为空但页面确实发了查询：查询可能走 WebSocket / SSE，或写在 iframe / Web Worker 里；
- 列表里有请求但标「未计入」：把那条 URL 加进 `inject/main.js` 顶部的 `HIT` 正则即可。

观测云控制台的图表查询接口形如 `POST /api/v1/query_data`，请求体是 `{ queries: [{ q: "..." }], timeRange: [...] }`，提取逻辑已适配该结构（含 `SHOW_MEASUREMENT()` 这类指标查询）。

`demo.html` 可直接用浏览器打开，点「查询」会模拟接口耗时与扫描量，用来离线体验统计/历史/高亮/格式化；AI 功能需以扩展方式加载后使用。

## AI 配置

在面板「设置」页填写 Base URL、模型名、API Key（OpenAI 兼容接口）。Key 存在 `chrome.storage.local`，仅由后台 service worker 使用，不会暴露给页面上下文。

## 已知待校准项

在真实观测云控制台上首次验证时，两处可能需要按实际 DOM / 接口调整：

- `content/content.js` 的 `SELECTORS` 数组（输入框选择器）；
- `inject/main.js` 里匹配查询接口的正则、请求体语句字段与扫描量字段名。

## 许可证

GPL-3.0，见 [LICENSE](LICENSE)。
