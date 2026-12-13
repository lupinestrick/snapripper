# SnapRipper

给 Firefox [Sidebery](https://github.com/mbnuqw/sidebery) 用的本地快照清洗与架构重构工具。

标签攒到几百上千个时，直接把整份列表丢给大模型不仅费 Token，还容易出现幻觉丢标签、拆散原有折叠组或误动置顶页。SnapRipper 先在浏览器本地完成规则过滤、豁免保护与 0-Token 微簇压缩，所有重组都在本地先生成差分（Diff）预览，确认无误后再导出回 Sidebery JSON。

## 工作方式

```text
Sidebery v5 JSON ─▶ 豁免/置顶/子树保护 ─▶ Rule DSL / 本地微簇预聚类 ─▶ AI 架构方案 & 差分预览 ─▶ 导出
```

- **可控的本地预处理**：支持 URL 去重、同域名合并以及多条件组合的 Rule DSL（域名、路径、标题、正则、排除项与优先级冲突检测），不依赖 AI 也能完成大部分日常整理。
- **0-Token 微簇压缩与 AI 架构师**：本地按域名、路径和原生树结构把零散标签压缩成全覆盖微簇，再交给模型生成多套重构方案；支持实时流式思考链、多会话后台并发、蓝图画布拖拽微调以及长尾大簇按需拆分。
- **AI 规则助手**：支持从当前快照未命中域名提炼规则、点名引用已有规则做增量合并、实时试算命中数与优先级遮蔽提示。
- **不破坏原数据**：快照、规则和模型配置全部存在本地（IndexedDB / localStorage），模型请求经由本地 `/api/ai/proxy` 转发（兼容 OpenAI、Anthropic、Gemini 协议）；支持会话内撤销与 JSON / Markdown / 书签 HTML / 纯链接导出。

## 运行与测试

```bash
npm install
npm run dev
```

```bash
npm run build            # 生成 Panda CSS tokens 并执行 Next.js 生产构建
npx tsx tests/runAll.ts  # 运行单元测试套件
```

<details>
<summary>开发脚本与边界说明</summary>

- 浏览器 UI 回归（需本机 Chrome，使用独立资料与模拟模型响应）：`npx --yes --package playwright -c "node tests/ruleReliability.browser.cjs"`
- 微簇聚类稳定性回放：`npx tsx tests/clusterStability.ts [快照.json ...]`
- 本地保护边界：置顶页、内部页面与原生子树在重组期间默认豁免；已保存的自定义提示词不会被版本更新自动覆盖，可在设置中手动恢复默认。

</details>
