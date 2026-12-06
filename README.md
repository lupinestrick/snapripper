# SnapRipper

本地优先的 Firefox [Sidebery](https://github.com/mbnuqw/sidebery) 快照编辑器与标签架构重构工具。  
导入 Sidebery Snapshot JSON → 清洗、规则分类与 AI 重构 → 差分确认后导出可恢复的 JSON 快照。

---

## 模块分工

| 模块 | 职责 |
| :--- | :--- |
| **工作台** | 树形/扁平浏览标签结构、搜索（`Ctrl/Cmd + F`）与规则/标签筛选、批量建组、AI 打标与撤销（`Ctrl/Cmd + Z`） |
| **处理中心** | URL 去重、同域名合并、规则批处理；所有修改均先生成差分（Diff）预览再应用 |
| **规则引擎** | 组合条件匹配（域名、路径、标题、正则与排除项）、冲突检测、AI 规则生成、增量合并与校验导入 |
| **AI 架构师** | 本地预聚类为全覆盖微簇，结合多模型接口生成方案，支持蓝图画布拖拽/缩放微调与长尾拆分 |
| **系统设置** | 主题切换、模型供应商与置顶管理、整理豁免偏好、提示词模板及本地配置导入/导出 |

---

## 本地运行

```bash
npm install
npm run dev
```

常用命令：

| 命令 | 用途 |
| :--- | :--- |
| `npm run dev` | 启动本地开发服务器 |
| `npm run build` | 生成 Panda CSS tokens 并执行 Next.js 生产构建 |
| `npx tsx tests/runAll.ts` | 运行全部单元测试 |

---

## 数据与隐私

- 快照、规则与模型配置均保存在浏览器本地，不依赖外部数据库。
- 模型请求通过本地 `/api/ai/proxy` 转发，支持 OpenAI、Anthropic、Gemini 协议及自定义兼容接口。

---

<details>
<summary>开发回归测试与内部机制说明</summary>

- **浏览器 UI 回归**（需本机 Chrome，使用独立资料与模拟模型响应）：
  ```bash
  npx --yes --package playwright -c "node tests/ruleReliability.browser.cjs"
  ```
- **微簇聚类稳定性回放**（支持 `--pairs=标注.json` 验证正反例）：
  ```bash
  npx tsx tests/clusterStability.ts [快照.json ...]
  ```
- **安全边界**：规则排序、停用零匹配规则、导入合并/替换与 AI 增量应用均先校验并支持会话内撤销；旧版浏览器中已保存的自定义提示词不会被新版本自动覆盖（可在系统设置中手动“恢复默认”）。

</details>
