本次审查覆盖整个 `src/` 目录（约 120 个源文件），由 14 个并行审查者按正确性、安全、性能、使用逻辑与交互、UI 布局与视觉、可访问性、架构、测试缺口 8 个维度分头阅读，再对每条 finding 逐条做对抗式核实。原始 265 条 findings 经去重后为 244 条，其中 236 条确认成立、4 条待确认、4 条被推翻；确认与待确认合计的严重度分布为 critical 1、high 46、medium 145、low 48。

整体判断：问题并非零散分布，而是沿三条主线集中。数据完整性最危险——跨面板父子链接、快照切换竞态、拖拽导入绕过确认都可能在默认路径或正常操作下造成不可逆的数据损坏或丢失。安全面次之——AI 代理的 SSRF、密钥进入 URL 与持久化记录、配置备份可重定向密钥、以及全量 favicon 外发，构成一条从服务端到前端的泄漏链。性能问题则以全局热点的形式出现：persist 每次 set 全量序列化、AI 流式期间整页重渲染、规则匹配热路径重复编译。可访问性更接近系统性缺失而非个别疏漏；架构与测试则暴露了规则语义多处分叉、核心流程无法独立验证。因此修复顺序应是先堵数据与安全缺口，再处理高频性能热点，最后偿还可访问性与架构债。

编号规则：COR = 正确性与潜在问题，SEC = 安全，PFM = 性能，UX = 使用逻辑与交互流程，UI = UI 布局与视觉，A11Y = 可访问性，ARCH = 架构与更优解，TEST = 测试缺口。

## 优先处理 Top 10

- **[P0] [SEC(1)] [已修复] AI 代理接口存在 SSRF** — 仅黑名单两个主机名且跟随重定向，可借代理访问内网与云元数据，是唯一被确认的可利用 critical 漏洞（src/app/api/ai/proxy/route.ts:33）
- **[P0] [COR(1)] [已修复] batchUpdatePanel 只改选中节点 panelId，子节点保留旧面板导致跨面板父子链接** — 移动父标签即产生跨面板 parentId，导出后 Sidebery 层级错乱或丢标签，默认操作路径即可触发（src/services/treeOperations.ts:186）
- **[P0] [COR(20)] [已修复] AI 打标建组流程缺少快照变更守卫，切换快照后可能用旧快照结果覆盖新快照** — 等待 AI 返回期间换快照会用迟到结果覆盖当前数据，可能造成整份快照丢失（src/components/process/ProcessPage.tsx:731）
- **[P0] [COR(19)] [已修复] 根容器拖拽导入快照绕过覆盖确认，且可在弹窗打开时覆盖当前快照** — 拖入任意 JSON 即无确认清空撤销栈，还可能被旧 Diff 结果静默覆盖（src/app/page.tsx:130）
- **[P1] [COR(4)] [已修复] 流式响应提前清除超时并移除中止监听，上游流可永久挂起** — 上游发完 SSE 响应头后卡死会永久占用连接，停止按钮与超时均失效（src/app/api/ai/proxy/route.ts:64）
- **[P1] [COR(18)] [已修复] 切换供应商用全局 apiKey 覆盖当前槽位，凭据导入后可能丢失已有密钥** — 凭据导入造成的不一致状态会在切换供应商时静默清空已有 API Key（src/store/useConfigStore.ts:511）
- **[P1] [SEC(2)] [已修复] Gemini API Key 拼进 URL 并随错误消息持久化** — 密钥进入 URL、日志与错误消息，还会写入持久化聊天记录并再次发给模型供应商（src/services/aiService.ts:83）
- **[P1] [SEC(3)] [已修复] 配置备份导入可重定向已有密钥到攻击者端点** — 导入仅给 warning 不阻断，恶意备份可保留本机密钥并把端点改到攻击者地址（src/services/configBackup.ts:1114）
- **[P1] [SEC(4)] [已修复] 所有标签页 favicon 均请求 Google** — 每一行标签的域名都外发给 Google，本地浏览快照工具等于持续泄露完整浏览历史（src/components/editor/TabTreeView.tsx:383）
- **[P1] [PFM(2)] [已修复] zustand persist 在每次 set 时同步序列化整份快照与撤销栈写入 IndexedDB，打标每批触发全量合并与持久化** — 搜索每输入一个字符或 AI 流式每秒约 6 次都在主线程 stringify MB 级数据，是影响面最广的全局卡顿源（src/store/useSnapshotStore.ts:1556）

## 正确性与潜在问题

### [P1] [COR(1)] [已修复] batchUpdatePanel 只改选中节点 panelId，子节点保留旧面板导致跨面板父子链接
- 位置: src/services/treeOperations.ts:186
- 现状: batchUpdatePanel 仅在 `idsToUpdate.has(node.id)` 时写 panelId，递归子节点不继承 targetPanelId；useSnapshotStore.ts:937 的 moveSelectedToPanel 调用后直接 flattenTabTree，父节点在新面板而子节点仍在旧面板，却保留 parentId。
- 影响: 导出快照出现跨面板 parentId，Sidebery 导入层级错乱或丢失；selectAll 或关闭级联选择时可稳定触发。
- 建议: 移动节点时递归更新整棵子树 panelId；若只移动单节点，则提升子节点并清理 parentId/lvl，与 reorganizeTabsIntoPanels 的跨面板清理保持一致。

### [P1] [COR(2)] [已修复] 低于阈值的规则命中仍被 diffEngine 抽到 ruleOwned，导致未生效规则的标签被排到前面
- 位置: src/services/diffEngine.ts:411
- 现状: diffEngine.ts:292-294 对所有命中规则写入 decisions，不判断阈值；applyRulesToTreeNodes 在 ruleEngine.ts:549-605 将低于阈值命中放回 unassignedNodes 末尾，diffEngine.ts:411-412 又按 decisions 抽出 ruleOwned，445-453 放到 `[...ruleOwned, ...currentTree]` 前部。
- 影响: 未生效规则把命中标签排到面板前部；仅顺序变化时被 464-469 的 unchanged 判定掩盖，与其他变更同时出现则顺序错乱进入快照。
- 建议: decisions 只记录达到阈值并实际执行动作的规则归属，或由 applyRulesToTreeNodes 的实际分组/移动结果驱动 ruleOwned。

### [P1] [COR(3)] [已修复] treatExistingGroupsAsUnit=false 实际无效：分组标签在 applyRulesToTreeNodes 中被无条件排除
- 位置: src/services/ruleEngine.ts:232
- 现状: isTabEligibleForRules 第 232 行无条件 `if (isGroupTab(tab)) return false`，使 applyRulesToTreeNodes 第 503 行 `node.isGroup && settings.treatExistingGroupsAsUnit` 不可达；diffEngine.ts:299-300 在 treatExistingGroupsAsUnit=false 时仍将 group unit 放入 candidates 并写 decisions。
- 影响: 关闭“现有分组作为整体”后分组仍无法参与规则建组，却可能被 diffEngine 移动/重排，开关无效且 diff/apply 资格不一致。
- 建议: 为 isTabEligibleForRules 增加 allowGroupNodes 并统一 diffEngine/applyRulesToTreeNodes 的资格判定；补充 treatExistingGroupsAsUnit=false 回归测试。

### [P1] [COR(4)] [已修复] 流式响应提前清除超时并移除中止监听，上游流可永久挂起
- 位置: src/app/api/ai/proxy/route.ts:64
- 现状: 返回 SSE 响应前 `clearTimeout(timeoutId)`，finally 随即移除 onClientAbort，controller 不再随客户端断开而 abort；aiService.ts:861/973/1142 的 Anthropic/Gemini/OpenAI 流式分支同样在 consumeSSEStream 前清超时，OpenAI 回退非流式也沿用已清空定时器的 signal。
- 影响: 上游发出 200 text/event-stream 后卡死将永久等待/占用连接，停止按钮只能停 UI，timeoutMs 对流式阶段失效。
- 建议: 用 ReadableStream 包装透传流，按 chunk 重置空闲超时，在 cancel 与客户端 abort 时调用 controller.abort()，流结束后再清理监听；回退非流式前重新设置超时。

### [P1] [COR(5)] [已修复] 打标结果丢弃 tags: []，复核无法清除错误标签且全量重打无法移除旧标签
- 位置: src/services/aiTaggingService.ts:370
- 现状: parseTaggingBatchResponseDetailed 只在 `cleanedTags.length > 0` 时写 tags[tabId]（370-372），coveredTabIds 包含空标签页；复核循环 795 只遍历 parsedVerify.tags，全量重打时 store 以 `{ ...curr.aiTabTags, ...result.tabTags }` 合并（useSnapshotStore.ts:836）。
- 影响: 明确返回 tags: [] 的标签无法清除旧错误标签，复核和全量重打都残留旧标签。
- 建议: 解析结果暴露显式空标签 tabId 集合；复核时将 mergedTags[tid] 置空/删除，全量模式按删除键写回 store 而非只合并。

### [P1] [COR(6)] [已修复] crossPanelMerge / createGroupTabs 存在两份状态，顶层 setter 不同步 rulesSettings，开关实际无效
- 位置: src/store/useConfigStore.ts:835
- 现状: setCrossPanelMerge/setCreateGroupTabs 只写顶层字段，DEFAULT_RULES_SETTINGS 中两字段默认 true；ruleEngine.ts:552 读 settings.createGroupTabs，diffEngine.ts:407 传入的是 rulesSettings，RulesPage.tsx:454 也优先读嵌套值；configBackupActions.ts:133 导入 rules 时同样不同步顶层。
- 影响: 从 ProcessPage/AI 设置关闭开关不生效，规则仍生成原生组或跨面板合并，界面显示与实际行为不一致。
- 建议: 删除重复字段统一以 rulesSettings 为唯一来源；或 setter 同步写两处并在导入时归一化，ruleEngine 改读显式 options。

### [P1] [COR(7)] [已修复] 反问诊断请求未传入 AbortSignal，停止按钮无法取消网络请求
- 位置: src/components/ai/AIPage.tsx:781
- 现状: 创建 diagController 并 beginAiGeneration，但 sendArchitectDiagnosisRequest 的 options 未传 signal；repairSchemesIfNeeded（1219）同样未传 controller.signal。aiService.ts:765-772 仅在 options.signal 存在时绑定 abort。
- 影响: 点击停止只清除 UI 状态，诊断/修复请求继续消耗 token 并可能并发；结果在 797 行被静默丢弃。
- 建议: 诊断 options 传 `signal: diagController.signal`，修复 options 传 `signal: controller.signal`，并在卸载/关闭时统一 abort。

### [P1] [COR(8)] [已修复] 删除对话历史无确认、无撤销，误点即永久丢失整个会话
- 位置: src/components/ai/AIPage.tsx:1890
- 现状: AIPage.tsx:1890、1990 与 AppSidebar.tsx:576 都直接 `onClick={() => deleteAiChatSession(session.id)}`，无确认/撤销；useSnapshotStore.ts:1378-1391 直接过滤会话并中止生成。
- 影响: 误点垃圾桶或“停止生成并删除对话”即永久丢失整个会话、方案与报告，且按钮紧邻编辑/生成操作。
- 建议: 三个入口收敛到统一 handler，删除前调用 confirmAction（生成中注明将中止），或提供短时撤销 toast。

### [P1] [COR(9)] [已修复] AI 规则助手中点击“停止”或切换历史会话后 isGenerating 永久卡住
- 位置: src/components/rules/AIRulesChatModal.tsx:300
- 现状: abortCurrentGeneration（300-305）先 abort 再把 abortControllerRef.current 置 null；handleSendMessage 的 finally（654-661）只有 `abortControllerRef.current === controller` 才执行 setIsGenerating(false)/setLiveTrace(null)，守卫恒为 false；catch 对 aborted 仅 toast 后 return。
- 影响: 点击停止、生成中切换/删除会话后 isGenerating 永久为 true，发送被拦截、按钮禁用，关闭重开弹窗也不恢复，只能刷新页面。
- 建议: abortCurrentGeneration 内同步重置状态，或不要在 finally 前清空 ref；关闭/切会话统一走同一清理函数。

### [P1] [COR(10)] [已修复] 多列卡片布局下规则写操作绕过撤销栈与校验，删除无确认且无法撤销
- 位置: src/components/rules/RulesPage.tsx:1049
- 现状: 网格布局 `onDelete={deleteRule}`、1045-1056 的 toggle/duplicate/reorder 及 612-618 handleSaveModal 直接调 store，绕过 useRulesUndoStore；623-624 handleMergeIntoExisting 直接 mergeRuleConditions+updateRule，ruleCommitActions.ts:300 commitRuleMergeDraft 也不调用 validateRules。
- 影响: 网格下删除无确认且不可撤销，编辑/复制/启停/排序不可撤销；合并路径可产生超过 50 条条件的非法规则，且批量撤销记录失效。
- 建议: 网格与分栏统一走 commitRule* 和 confirmAction；所有合并路径在提交前 validateRules，不合法时 toast 中止。

### [P1] [COR(11)] [已修复] 微簇检查器中的重命名/排除/AI 命名仅影响弹窗展示，不会进入实际聚拢与 Diff
- 位置: src/components/process/ProcessPage.tsx:1101
- 现状: onRunClusterAction 在 ai 模式传 clusterReport，local 模式 runDiffComputation 不接收排除/改名参数；effectiveClusterReport 只在 1436 行传给 MicroClusterInspectorModal，321-343 KPI 与 refineCount 仍用 clusterReport。
- 影响: 检查器中的排除、重命名、AI 命名仅影响弹窗展示；被排除簇仍参与聚拢和 AI 精炼消耗 token，改名不进入 DIFF 分组标题，结果与所见不一致。
- 建议: 让 effectiveClusterReport 成为 ProcessPage 单一数据源，KPI、handleRunAIClusterRefine、本地聚拢与 runDiffComputation 均消费它；本地聚拢显式传入排除/命名参数。

### [P1] [COR(12)] [已修复] 作用范围为空时静默回退为“全部面板”或首个面板并执行处理
- 位置: src/components/process/ProcessPage.tsx:362
- 现状: resolvedScope 在 selected 为空时回退 "all"，current 且 activePanelId=null 时回退 panelsList[0].id；而 212 行 scopedTabs 经 selectRefineTabs 返回 []。selectedProcessPanelIds 存在 config store，loadSnapshot/clearAllCache 均不清空。
- 影响: UI 显示 0 项/0 簇，但一键处理会静默处理全部面板或首个面板；换快照后旧面板 ID 残留形成僵尸范围。
- 建议: 抽出单一 resolveProcessScope 供显示与执行共用，空范围禁用执行而非回退；loadSnapshot/clearAllCache 清理或按当前 panels 过滤 selectedProcessPanelIds。

### [P1] [COR(13)] [已修复] “同步标签并补标长尾”会自我失效 refineSession，导致已审阅的微簇方案无法应用
- 位置: src/components/process/ProcessPage.tsx:549
- 现状: 在 remainingCount/限流检查前调用 mergeAiTabTags(directTagPatch)；useSnapshotStore.ts:726-727 总是生成新 aiTabTags，使 architectTagSignals→effectiveTopicTags→clusterReport 新对象；validSession（455-463）用 `session.parentReport === clusterReport` 判等，必为 false。
- 影响: 点“同步标签并补标长尾”后再预览/应用会提示快照/范围/粒度已变化并清空 refineSession，已付费 AI 精炼结果被丢弃；取消对话框也无法回滚已写入标签。
- 建议: validSession 改用稳定指纹（scopeKey+粒度+tab id 集合+原始快照引用）；把 mergeAiTabTags 移到限流与剩余数量检查之后。

### [P1] [COR(14)] [已修复] DiffSettingsModal 草稿状态只在首次挂载初始化，取消或外部开关后会保存过期值
- 位置: src/components/process/DiffSettingsModal.tsx:51
- 现状: local 状态只在首次挂载用 useState 初始化，106 行 `if (!isOpen) return null` 不重置；ProcessPage.tsx:1840 始终挂载该弹窗，Bento 的 StrategyPill 通过顶层 setter 改开关，而弹窗优先读 rulesSettings。
- 影响: 取消后再次打开仍显示旧草稿；Bento 刚切换的 crossPanelMerge/createGroupTabs 打开设置点保存会被静默写回旧值。
- 建议: isOpen 变为 true 时用 store 当前值重置全部 local 状态，或改为条件渲染每次挂载；统一开关数据源。

### [P1] [COR(15)] [已修复] 搜索/筛选命中的深层标签会被折叠状态隐藏，计数与可见行不一致
- 位置: src/components/editor/TabTreeView.tsx:44
- 现状: flattenVisibleTree（37-51）仅按 expandedIds 展开；filterTree（treeOperations.ts:119-124）保留命中节点祖先链，但 setSearchQuery/筛选 setter 不展开祖先，loadSnapshot 只展开根，collapseAll 后 expandedIds 为空。
- 影响: 搜索/筛选后 matchCount 显示命中数，但树中只看到折叠的不匹配祖先行，真正命中行不可见；AI 归类生成的新分组头也默认折叠。
- 建议: 筛选/搜索生效时自动展开含命中后代的祖先（flattenVisibleTree 增加 forceExpand 或 filterTree 收集祖先并与 expandedIds 求并集）；更新 rootNodes 时同步维护 expandedIds。

### [P1] [COR(16)] [已修复] 切换面板/搜索/筛选后选中集不清空，批量删除等操作会作用到不可见标签
- 位置: src/components/editor/WorkbenchView.tsx:184
- 现状: useSnapshotStore.ts:602-604 的 setActivePanelId 与 716-718 的 setSearchQuery/setPanelFilter 只更新筛选字段，不裁剪/清空 selectedIds；BatchBar.tsx:90/117-129 只要 selectedIds.size>0 就显示浮条，删除直接 deleteSelected，不按当前可见集合过滤。
- 影响: 切换面板或搜索隐藏已选项后，批量删除/固定/移至/建组会作用于视口不可见标签，极易误删。
- 建议: 面板切换或筛选变化时把 selectedIds 裁剪为当前可见项或清空；若保留跨视图选择，BatchBar 提示隐藏选中数并在删除前确认。

### [P1] [COR(17)] [已修复] ProcessPage / AIPage 的重置 effect 依赖派生对象 clusterReport，打标每批次都会清空用户手动设置的簇名称/排除项
- 位置: src/components/process/ProcessPage.tsx:227
- 现状: ProcessPage.tsx:219-226 由 aiTabTags→buildArchitectTagSignals→clusterReport 每次生成新对象，227-231 的 effect 以 `[clusterReport]` 为依赖清空 processRefineNames/processManualNames/processExcludedClusterIds；AIPage.tsx:484-501 同样在 clusterReport 变化时清空 architectRefineNames/ManualNames/ExcludedClusterIds/tailSelection。
- 影响: 后台打标每批次、切换标签联动或粒度都会静默清空用户手动命名/排除及已付费 AI 精炼结果。
- 建议: 仅在快照/scope 签名或簇 tab id 集合变化时重置，按簇 tabIds 签名保留仍存在的命名/排除，不要依赖派生报告对象引用。

### [P1] [COR(18)] [已修复] 切换供应商用全局 apiKey 覆盖当前槽位，凭据导入后可能丢失已有密钥
- 位置: src/store/useConfigStore.ts:511
- 现状: switchAIProvider（510-511）无条件 `apiKeysPool = { ...(aiConfig.apiKeys || {}), [currentSlot]: aiConfig.apiKey }`；credentialBackup.ts:339-357 合并凭据时 apiKey 与 apiKeys 独立处理，可产生 apiKey="" 且槽位有值；CredentialBackupModal.tsx:238-250 不做对齐。
- 影响: 导入只含 apiKeys 槽位的凭据后切换供应商，会把空全局 apiKey 写回当前槽位，静默丢失该槽位密钥。
- 建议: 切换时以 resolveAPIKey(aiConfig) 或 aiConfig.apiKeys?.[currentSlot] 为准回填；导入后同步全局 apiKey 与活跃槽位。

### [P1] [COR(19)] [已修复] 根容器拖拽导入快照绕过覆盖确认，且可在弹窗打开时覆盖当前快照
- 位置: src/app/page.tsx:130
- 现状: handleDrop（119-136）直接 `loadSnapshot(content, file.name)`，无 confirmAction、reader.onerror 或成功 toast；SnapshotFileHopupModal.tsx:185-210 的弹窗导入在 baselineDiff.hasChanges 或 undoStack.length>0 时会确认。Ark UI Dialog 使用 Portal，React 事件仍冒泡到根容器。
- 影响: 拖入 JSON 即清空 undoStack/aiTabTags 并丢弃未保存修改；弹窗打开时拖放仍替换快照，ProcessPage 本地 diffResults 未失效，随后确认应用会把旧 newSnapshot 写回，静默覆盖新快照。
- 建议: 根 drop 统一调用 SnapshotFileHopupModal 的确认导入逻辑；存在打开中的 Dialog 或 isAIDiffModalOpen 时忽略根 drop，并补 reader.onerror 与 toast。

### [P1] [COR(20)] [已修复] AI 打标建组流程缺少快照变更守卫，切换快照后可能用旧快照结果覆盖新快照
- 位置: src/components/process/ProcessPage.tsx:731
- 现状: handleRunAITagGrouping（613-757）在 await refineMicroClustersWithAI（637）与 startGlobalAiTagging（674）后无 rawSnapshot/epoch/scopeKey 校验；phase1 未传 AbortController，闭包内 rawSnapshot/allTabs 为旧值，731 行 computeSnapshotDiff 用旧快照。
- 影响: 期间导入新快照或清空缓存，旧标签写入新快照 aiTabTags，最终确认会把新快照替换成旧快照派生结果，造成数据丢失。
- 建议: 记录发起时 rawSnapshot/epoch/scopeKey，每个 await 后及 merge/setDiffResults 前校验并提示；为 phase1 传 AbortController，在 loadSnapshot/clearAllCache 时中止。

### [P1] [COR(21)] [已修复] AI 架构师默认展示“推荐方案”选项卡，但微调/快捷微调实际作用在 schemes[0]
- 位置: src/components/ai/AIPage.tsx:934
- 现状: SchemeTabsGroup（173-179）以 recommendedIdx 初始化 selectedIdx 但不回调 onSelectScheme，selectedTweakTarget 保持 null；activeRefineScheme（692-695）与 handleSendMessage（934）回退 msg.schemes[0]，而 pickRecommendedSchemeIndex 可返回非 0 索引。
- 影响: 界面高亮推荐方案，但 composer 微调目标、快捷微调与直接发送实际针对 schemes[0]，对错误方案发起付费微调。
- 建议: 把当前选中方案提升为受控 selectedSchemeId（初始推荐方案 id），SchemeTabsGroup 仅上报变更，activeRefineScheme/handleSendMessage 均按 id 解析并在新消息时重置。

### [P1] [COR(22)] [已修复] 跨快照聊天会话可对当前快照应用旧方案，静默产生空操作或错配分组
- 位置: src/components/ai/AIPage.tsx:1544
- 现状: loadSnapshot（useSnapshotStore.ts:520-561）不清空 aiChatMessages/aiChatSessions，方案消息无快照标识；handleApplyScheme（1525-1554）用 `messageClusterReport || clusterReport` 调 applySchemeToSnapshot，aiArchitectEngine.ts:1068-1084 按旧 tabIds 归类。
- 影响: 导入新快照后打开旧会话应用方案，tabId 不重合时退化为 0 归类仍提示成功，重合时错配标签；旧快照上下文还会带入新请求。
- 建议: 在方案消息/报告记录快照指纹（fileName+loadedAt+tab id 集合），应用前校验与当前 rawSnapshot 一致，不一致禁用或要求重新生成。

### [P1] [COR(23)] [已修复] 导入/清空快照只中止打标任务，不中止在途 AI 对话生成
- 位置: src/store/useSnapshotStore.ts:521
- 现状: loadSnapshot（521）与 resetToInitialSnapshot（564）只调用 abortAiTaggingTaskController；只有 clearAllCache（1509）调用 abortAllAiControllers。AI 对话控制器注册在 activeAiAbortControllers（1392-1397）。
- 影响: 导入/还原/清空快照后架构师、大纲、诊断请求继续消耗 token，完成后把旧快照方案追加到聊天，用户可能在新快照上应用。
- 建议: loadSnapshot/resetToInitialSnapshot/restoreSnapshotDataBackup 统一调用 abortAllAiControllers 并清空 generatingAiSessions。

### [P1] [COR(24)] [已修复] 撤销/重做只恢复快照，已剪枝的 AI 标签无法恢复；还原原件也会静默清空标签
- 位置: src/store/useSnapshotStore.ts:881
- 现状: deleteSelected（881）、applySnapshotUpdate（860/865）在入栈前先 pruneTagsState，undoStack 只保存 SideberySnapshot（894）；undo（1061-1076）仅恢复快照并用已剪枝 aiTabTags 再 prune。resetToInitialSnapshot（591）直接清空 aiTabTags 且未重置 proportionReport、未中止 AI 对话。
- 影响: 撤销/重做/还原后标签页恢复但 AI 标签永久丢失；还原后还遗留旧比例报告与在途生成。
- 建议: 历史记录保存 `{ snapshot, aiTabTags, aiTagFilter }` 或对齐标签栈，undo/redo 一并恢复；reset 时保留/剪枝标签或明确提示，并补 `proportionReport: null` 与 abortAllAiControllers。

### [P1] [COR(25)] [已修复] AI 打标进行中修改快照不递增 epoch，异步结果会把标签写回已删除/已替换的标签页
- 位置: src/store/useSnapshotStore.ts:851
- 现状: applySnapshotUpdate（851-873）与 deleteSelected（875+）未 abort 打标或递增 aiTaggingSnapshotEpoch；onProgress（813-829）与最终 result.tabTags（833-837）仍按旧 tab id 直接合并。BatchBar.tsx:117-129 删除按钮未随 isTagging 禁用。
- 影响: 打标期间删除/固定/移动标签或应用 diff，后续进度把已删标签的标签写回 aiTabTags；换快照后相同 tab id 会贴到新标签页，产生幽灵标签并污染统计。
- 建议: 所有改变 rawSnapshot/目标集合的 action 统一 invalidateAiTagging()（abort+递增 epoch）；合并前按当前有效 tab id 与 URL 过滤；打标期间禁用破坏性操作或先确认。

### [P1] [COR(26)] [已修复] 规则助手对话恢复写入 localStorage，但已挂载弹窗只在首次初始化读取，随后会覆盖恢复数据
- 位置: src/components/rules/AIRulesChatModal.tsx:153
- 现状: 只在首次挂载用 loadRuleChatSessions() 初始化 sessions，RulesPage.tsx:1120 常驻渲染；restoreSnapshotDataBackup 在 snapshotDataBackup.ts:405 只写 localStorage；自动保存 effect（240-273）会用旧 sessions 覆盖写回。
- 影响: 规则页恢复数据后弹窗仍显示旧历史，发送任意消息即覆盖刚恢复的对话记录；组件与服务还各定义一份存储 key。
- 建议: 把 rule chat sessions 放入 store 让恢复流程更新同一状态，或监听 storage/版本号在恢复后重新加载；统一导出存储 key 常量。

### [P1] [COR(27)] [已修复] 配置导入直接 setState，绕过 setCustomExemptPatterns 导致导入的自定义豁免域名当次不生效
- 位置: src/components/settings/ConfigImportModal.tsx:143
- 现状: ConfigImportModal.tsx:138-144 直接 `useConfigStore.setState(nonRulePlan.patch)`，configBackupActions.ts:119-121 同样直接 setState；只有 setUISettings（useConfigStore.ts:411-418）与 persist merge 会调用 setCustomExemptPatterns，urlHelper.ts:16 的模块级 activeCustomExemptPatterns 不更新。
- 影响: 导入含 customExemptPatterns 的配置后，本次会话 process/AI/规则/diff 的豁免判定仍用旧列表，设置页显示与实际行为不一致。
- 建议: 导入统一经过 store action，或 setState 后显式 setCustomExemptPatterns；更稳妥由 store 订阅 uiSettings.customExemptPatterns 同步缓存。

### [P2] [COR(28)] [已修复] 流式 usage 回调被多次触发，导致调用次数与 Token 统计重复累加
- 位置: src/services/aiService.ts:498
- 现状: consumeSSEStream 中 Anthropic 在 message_start（474-480）与 message_delta（481-486）各调用 onUsage，Gemini（497-504）无 usageReported 去重，仅 OpenAI（517-523）有；AIPage.tsx:1149-1153 每次回调 recordAIUsage，useConfigStore.ts:443-458 每次 callsToday+1 并累加 token。
- 影响: 一次流式请求被计为多次调用、输出 token 重复累加，dailyCallLimit/dailyTokenLimit 提前耗尽，统计失真。
- 建议: 每次请求只上报一次 usage：Anthropic 合并 input/output 在流结束回调，Gemini 仅最后一个 usageMetadata 或流结束上报，或在 consumeSSEStream 累计后统一回调。

### [P2] [COR(29)] [已修复] 快照数据包恢复仅做浅校验，可注入畸形聊天消息导致 AI 页崩溃
- 位置: src/services/snapshotDataBackup.ts:223
- 现状: 恢复仅 `Array.isArray(data.aiChatMessages) ? filter(isRecord) : []`，不校验 id/sender/text；aiChatSessions 只校验 id 字符串；ruleChatSessions 只做 Array.isArray（257）就写 localStorage。
- 影响: 畸形备份可让 AIPage.tsx:2266 的 MarkdownView `content.split` 抛 TypeError 崩溃 AI 页；畸形规则会话也会破坏规则助手加载。
- 建议: 恢复时按 schema 归一化并丢弃非法项（校验消息 id/sender/text、会话结构、数组长度上限），记录 warning 后再写入 store/localStorage。

### [P2] [COR(30)] [已修复] diffEngine 的 unchanged 判定按 id 查 Map 而非按位置比较，会丢弃真实的重排结果
- 位置: src/services/diffEngine.ts:464
- 现状: unchanged 用 `originalById.get(String(tab.id))` 比对 panelId/parentId/lvl，不比较 flattened 与 originalTabs 的索引/顺序。
- 影响: 仅顺序重排（如 ruleOwned 前置、跨面板聚合重排）且字段未变时被判 unchanged，469 行回退 originalTabs 丢弃重排；一旦有其他变更重排又突然出现。
- 建议: 按索引比较 flattened[idx] 与 originalTabs[idx] 的 id/字段，或比较 flatten 后的 id 序列是否一致。

### [P2] [COR(31)] [已修复] reorganizeTreeIntoCategories 把所有 preservedNodes 放到树最前面，且后代命中即保留整棵祖先子树
- 位置: src/services/treeOperations.ts:311
- 现状: 第 311 行把所有 preservedNodes 放到 finalTree 最前，违背 244 行“must stay in place”；277 行 isPreserved 只要子树任一后代命中 preserveTabIds 就保留整棵根子树。
- 影响: 置顶/豁免/锁定标签整体跑到树顶部，改变原顺序；只排除一个深层子标签也会让同根下未排除的兄弟标签退出分类。
- 建议: 记录根节点原位置，按原顺序交错回填 preservedNodes 与分类 header；对根节点递归拆分 children，仅保护命中分支，其余子分支照常分类。

### [P2] [COR(32)] [已修复] isGroupTab 使用 includes("group.html")，普通网页 URL 会被误判为分组标签
- 位置: src/services/snapshotParser.ts:28
- 现状: 已匹配 `/sidebery/group.html` 后又用 `lower.includes("group.html")` 宽泛判断，任意含该串的普通网页都被当分组。
- 影响: 普通 URL 如 https://example.com/group.html 会被覆盖标题、在聚类/去重/导出 URL 中被排除，甚至被 pruneEmptyGroups 当空组清理。
- 建议: 删除 `includes("group.html")`，只保留 `/sidebery/group.html`、`about:blank#group`、`group:` 前缀等明确特征。

### [P2] [COR(33)] [已修复] cleanUrlForAI 删除跟踪参数后没有把 parsed.search 拼回结果，所有查询参数被全部丢弃
- 位置: src/utils/urlHelper.ts:95
- 现状: 删除 trackingParams 后只返回 hostname+pathname，未拼回 parsed.search，删除循环成为死逻辑。
- 影响: AI 摘要中 youtube.com/watch?v=xxx 变为 youtube.com/watch，搜索 ?q=、商品 ?id=、GitHub ?tab= 等查询上下文全部丢失，分类/聚类质量下降。
- 建议: 删除跟踪参数后拼回 parsed.search（必要时限制长度），并补 ?v=/?id= 保留参数单测。

### [P2] [COR(34)] [已修复] extractDomainByMode 的 suffix/keyword 模式缺少大量公共后缀，会把无关域名合并成一组
- 位置: src/services/domainMergeEngine.ts:74
- 现状: MULTI_PART_TLDS 仅少量组合，缺 co.in、com.mx、com.tr、co.za、com.vn 及 github.io 等；suffix 模式返回 co.in，keyword 模式返回 Co。
- 影响: a.co.in 与 b.co.in 等无关站点被合并进同一分组，默认 matchMode=suffix 直接受影响。
- 建议: 引入公共后缀列表或扩充常见 ccSLD/私有后缀；无法识别时保守保留完整 hostname，keyword 模式基于 eTLD 取主体。

### [P2] [COR(35)] [已修复] 重复 URL 判定规则在 getDuplicateUrlSet、去重、健康检查与导出之间不一致
- 位置: src/services/treeOperations.ts:137
- 现状: getDuplicateUrlSet 用原始 tab.url 计数、仅排除 about:，不排除 pinned/exempt、不去 #hash；deduplicateTreeNodes（578-586）与 buildFilteredExportSnapshot（snapshotDataService.ts:340-353）则去 #hash 并跳过 isExemptUrl；computeSnapshotHealth 混合两种口径。
- 影响: ProcessPage.tsx:207 用去 hash 后的 URL 查原始 Set，带 hash 的重复 URL 永远查不到；仅 pinned 标签构成的重复被统计却不会被去重，界面统计与实际结果不符。
- 建议: 抽出统一 normalizeUrlForDedup 与 isDeduplicableTab，getDuplicateUrlSet、去重、健康检查、导出全部复用。

### [P2] [COR(36)] [已修复] buildFilteredExportSnapshot 去重或按面板过滤时直接丢弃父标签，子标签留下悬空 parentId
- 位置: src/services/snapshotDataService.ts:349
- 现状: 对 flattenTabTree 结果按 URL 去重时直接 continue 丢弃重复父标签，子标签仍保留并指向已删除 parentId；按面板过滤（332）遇到跨面板父子同理。
- 影响: 导出快照结构非法，rawTabsFormat 按 lvl 重建时子标签挂到错误前序标签下，Sidebery 导入可能丢弃或错位。
- 建议: 在树结构上执行去重/面板过滤，删除父节点时提升或递归删除子节点；导出前清理 parentId 不在剩余集合中的标签（重置 -1/lvl 0）。

### [P2] [COR(37)] [已修复] reorganizeTabsIntoPanels 复用旧 panel_cat_N 面板名/颜色，且跨面板清理只重置当前节点 lvl
- 位置: src/services/treeOperations.ts:437
- 现状: 以 index 生成 panel_cat_N，复用已有面板时不更新 name/color，同名类别还会创建多余空面板；473-477 清理跨面板父级时只重置当前节点 parentId/lvl，后代 lvl 保持旧深度。
- 影响: 第二次面板重组时分类与面板标题/颜色错位；跨面板父标签被提升为根后孙标签 lvl 跳跃，rawTabsFormat 导出只写 lvl，导入层级错乱。
- 建议: 按类别名稳定生成不与现有面板冲突的 id，复用时同步更新 name/color 并先按名称去重；清理跨面板父级后递归调整整棵子树 lvl，或重建树后 flatten 生成一致 lvl。

### [P2] [COR(38)] [已修复] domain 字段的 contains 与 equals 被实现成同一种后缀匹配，默认“含”条件无法按子串命中
- 位置: src/services/ruleEngine.ts:93
- 现状: domain 字段把 contains 与 equals 都实现为 `haystack === cleanNeedle || haystack.endsWith(\`.${cleanNeedle}\`)`；默认条件为 domain/contains，界面标签“包含/等于”。
- 影响: `domain contains google` 对 google.com/docs.google.com 均不命中，`equals github.com` 却命中 docs.github.com，与界面语义不符，用户误以为规则失效。
- 建议: 区分语义：contains 做子串匹配、equals 精确匹配，或新增显式“域名后缀/子域”操作符并修正 UI/AI 文案；注意 commitRuleExcludeDomain 依赖后缀语义需同步调整。

### [P2] [COR(39)] [已修复] 替换导入缺少全局设置字段时会重置用户当前的 treatExistingGroupsAsUnit / defaultMinThreshold
- 位置: src/services/ruleValidation.ts:268
- 现状: parseRulesImport 对未提供的全局设置无条件填默认值（256-257 `treatExistingGroupsAsUnit ?? true`、`defaultMinThreshold ?? 2`），prepareRulesImport 替换模式 `{ ...current, ...imported }` 覆盖 current。
- 影响: 导入仅含 rules 的旧版/残缺规则文件会静默重置用户当前全局设置，与“未提供可选全局设置不被清掉”的意图不符。
- 建议: 保留字段是否出现的信息，替换模式按 `imported.x ?? current.x` 合并，仅显式提供时覆盖；补 legacy 文件测试。

### [P2] [COR(40)] [已修复] 规则条件 50 条上限校验缺失：合并/排除域名与检查器追加条件可突破上限并先写入后报错
- 位置: src/components/rules/ruleCommitActions.ts:300
- 现状: commitRuleMergeDraft（300）与 commitRuleExcludeDomain（334-343）直接提交，不调用 validateRules；RuleInspectorBody.tsx:1479-1493 添加条件时 commitCandidate 先写入第 51 条，之后才检查 path 为 rules[0].conditions 的 limitIssue，无法拦截。
- 影响: 规则可突破 MAX_CONDITIONS_PER_RULE=50，导出的备份因 validateRules 失败无法再导入，AI 增量应用也会被阻塞；界面报错时数据已被改写，可重复提交第 52、53 条。
- 建议: 所有合并/追加路径提交前对 candidate 做完整 validateRules 或检查条件数量上限，超限时返回错误并保持 pending 状态不写入。

### [P2] [COR(41)] [已修复] AI 打标仅运行前检查一次限额，单次批量运行可远超 dailyCallLimit/dailyTokenLimit
- 位置: src/hooks/useGlobalAiTaggingRunner.ts:62
- 现状: 仅在启动前调用一次 checkAICallLimits；runBatchTabTagging（aiTaggingService.ts:635-722）逐批请求并通过 onUsage 累加，循环及复核阶段不再检查限额。
- 影响: dailyCallLimit=5 而快照需 20 批时仍发出 20+ 次调用，dailyTokenLimit 同样整轮突破。
- 建议: 每批及复核前用累计 usage + callSettings 重新校验（读 useConfigStore.getState()），超限以明确错误中止并保留已完成批次标签。

### [P2] [COR(42)] [已修复] 诊断/大纲/精炼回复未包含可解析 JSON 时直接抛错，整轮交互失败
- 位置: src/services/aiArchitectEngine.ts:596
- 现状: extractGrillRoundFromResponse（596）与 extractOutlineFromResponse（467）直接 extractAndParseJSON(rawResponse)，aiService.ts:1564 无 JSON 时抛错；sendArchitectDiagnosisRequest/sendArchitectOutlineRequest 无 try/catch；aiClusterRefineService.parseRefinePlan（194）非法 JSON 也抛错。
- 影响: 模型只输出自然语言或 JSON 截断时整轮交互失败，已生成文本丢失；大纲失败还会落入本地兜底，精炼仅 toast。
- 建议: 解析包 try/catch，失败时保留 cleanedText 降级为纯文本回复或提示重试；记录原始响应便于重试。

### [P2] [COR(43)] [已修复] repairJSONString 在字符串字面量内误删 //、/* 与省略号，破坏合法 JSON
- 位置: src/services/aiService.ts:1437
- 现状: repairJSONString 用正则删除 //、/* */ 与 `\.{3,}`，不跟踪字符串状态；extractAndParseJSON 原生 parse 失败后调用它。
- 影响: 字符串内 "A//B"、路径、中文描述中的 "..." 被截断或删除，修复其他语法缺陷时破坏合法内容。
- 建议: 改为逐字符状态机（跟踪引号与转义）只处理字符串外注释和尾逗号，移除全局省略号替换。

### [P2] [COR(44)] [已修复] AI Diff 预览策略切换会回写并持久化全局 crossPanelMerge 配置
- 位置: src/store/useSnapshotStore.ts:1460
- 现状: updateProcessedTreeTarget 在 options.crossPanelMerge 与当前值不同时调用 setCrossPanelMerge；AIDiffModal.tsx:206-224 handleStrategyChange 切换预览策略即触发，useConfigStore persist 无 partialize 会落盘。
- 影响: 差分预览试看“原地建组/跨面板归并”永久改写全局 crossPanelMerge，关闭弹窗也不回滚；selectedMode 只写不读为死状态。
- 建议: 预览策略仅存 AIDiffModal/aiProcessedCache 局部字段，应用时再按用户意图写回；删除 selectedMode。

### [P2] [COR(45)] [已修复] 配置迁移：旧内置供应商与已有自定义供应商同 baseUrl 时丢失 API Key，旧 provider="custom" 且无 customProviders 时当前配置被清空
- 位置: src/store/useConfigStore.ts:930
- 现状: 迁移 alreadyExists 分支只 migratedIdMap.set 后 continue，不复制 builtinKey 槽位的 apiKeys/baseURLs/models/cachedModels/pinnedModels 到 match.id；provider==="custom" 且 customProviders 为空时迁移循环只遍历 BUILTIN_PROVIDER_KEYS，resolvedProvider 落到 ""。
- 影响: 旧内置供应商与同 baseUrl 自定义供应商并存时切到自定义 id 后 apiKey 变空；旧版 provider="custom" 无 customProviders 时当前配置被清空，密钥留在池中不再使用。
- 建议: alreadyExists 分支在目标槽为空时复制源槽位数据；识别 provider==="custom" 时合成 legacy CustomAIProvider 并保留槽位，或在 UI 提示恢复。

### [P2] [COR(46)] [已修复] updateSchemeInChat / updateOutlineInChat 缺少目标会话参数，切换会话时异步结果丢失或写错会话
- 位置: src/store/useSnapshotStore.ts:1322
- 现状: updateSchemeInChat（1322-1341）与 updateOutlineInChat（1342-1356）只映射 state.aiChatMessages 并写回 activeChatSessionId 对应会话；addAiChatMessage（1252-1266）已有 targetSessionId 支持。
- 影响: 拆簇/批量细分/蓝图保存等异步操作完成后若用户切换会话，结果写入当前会话时找不到 msgId 而静默丢失，AIPage.tsx:1418 的过期检查还会误报方案已切换。
- 建议: 增加 targetSessionId 参数，AIPage 发起异步时捕获 originSessionId 并在回调传入。

### [P2] [COR(47)] [已修复] IndexedDB 写入失败被静默吞掉，迁移失败仍删除 localStorage 旧数据，导致快照永久丢失
- 位置: src/store/useSnapshotStore.ts:431
- 现状: 迁移代码 `await idbSet(name, legacy).catch(() => {}); localStorage.removeItem(name)`，写入失败仍删唯一副本；普通 setItem（442-449）在 idbSet 失败时仅 console.warn 后 return，不降级 localStorage 也不提示。
- 影响: IDB 配额不足/隐私模式/被阻塞时，刷新后快照、AI 会话、撤销历史可能回到旧数据或永久丢失，用户以为已保存。
- 建议: 仅 idbSet 成功后再 removeItem；失败时保留 localStorage 或降级写入并暴露持久化错误状态/toast；记录 removeItem 异常。

### [P2] [COR(48)] [已修复] 内存 undo/redo 栈无上限，与持久化 slice(-5) 不一致
- 位置: src/store/useSnapshotStore.ts:865
- 现状: 内存 undoStack 入栈均为 `[...undoStack, rawSnapshot]` 无上限（865/894/924/952/1047/1092/1196/1229 等），partialize 则 slice(-5)（1571-1572）。
- 影响: 长会话内存随操作线性增长；刷新后撤销步数突缩为 5，行为不一致。
- 建议: 定义 MAX_UNDO_STEPS，入栈即 slice(-MAX_UNDO_STEPS)，内存与持久化共用同一上限。

### [P2] [COR(49)] [已修复] 快照加载/刷新后筛选状态不一致：panelFilter 丢失且 containerFilter 未重置
- 位置: src/store/useSnapshotStore.ts:1556
- 现状: partialize 持久化 activePanelId 但无 panelFilter，merge 未由 activePanelId 重建 panelFilter；loadSnapshot（541）重置 panelFilter 却漏掉 containerFilter，resetToInitialSnapshot（580）与 clearAllCache（1521）有重置。
- 影响: 刷新后侧栏/工作台显示“全部”而 ProcessPage current 按某面板统计；换快照后旧容器筛选仍生效，树为空并显示旧“容器: xxx”胶囊。
- 建议: 同时持久化 panelFilter 并在 merge 校验 panelId 仍存在（或由 activePanelId 推导）；loadSnapshot 补 `containerFilter: null`，抽取 resetWorkbenchFilters 复用。

### [P2] [COR(50)] [已修复] 反问诊断、离线方案与微簇精炼使用未过滤的 clusterReport，忽略重命名/排除
- 位置: src/components/ai/AIPage.tsx:742
- 现状: 启动页统计（613-641）用 effectiveClusterReport，但 handleRunDiagnosis（742）、handleInstantLocalSchemes（852）、handleRunArchitectClusterRefine（529）及 tailReport 生成（577-589）仍用原始 clusterReport，未应用 overrides。
- 影响: 已排除簇仍进入反问/离线方案/精炼，重命名丢失，启动页数字与实际请求不一致。
- 建议: 三处统一改为 `effectiveClusterReport || clusterReport`，tail report 先套用 manual/refine names 与 excludedClusterIds。

### [P2] [COR(51)] [已修复] AddProviderForm 自动拉取模型存在竞态，旧请求结果会覆盖新输入
- 位置: src/components/ai/AddProviderModal.tsx:157
- 现状: useEffect 在 baseUrl/apiKey/type 变化 650ms 后调用 runFetchModels，cleanup 只 clearTimeout；runFetchModels（114-155）无 requestId/AbortController，直接 setFetchedModels/setFetchHint/finally setFetching(false)。
- 影响: 旧请求晚到覆盖新 URL 的模型列表与提示并提前关闭 loading；输入 Key 中途停顿 650ms 就用半截 Key 请求并闪现 401。
- 建议: 维护递增 requestId 或 AbortController 只接受最新结果，清理时 abort；自动拉取改为失焦/点击触发。

### [P2] [COR(52)] [已修复] 批量细分大簇缺少过期校验，切换会话/编辑后结果静默丢失
- 位置: src/components/ai/AIPage.tsx:1432
- 现状: handleBatchSplitLargeClusters 在 1487-1502 await splitClusterWithAI 后无校验，直接 1508 updateSchemeInChat；单簇拆分 1417-1421 有 rawSnapshot/方案引用校验。
- 影响: 最多 3 次串行拆分期间切换会话/编辑方案/重载快照，结果静默丢失或覆盖刚做的编辑，仍提示“已完成细分”；1472 行重复 flattenTabTree。
- 建议: 每次 await 后复用过期检查，失效则中止剩余拆分并 toast；复用已 memo 的 allTabs/tabById。

### [P2] [COR(53)] [已修复] 蓝图画布分类卡片拖拽未写入 dataTransfer，Firefox 下拖拽不生效
- 位置: src/components/ai/BlueprintCanvasModal.tsx:909
- 现状: 未分配池卡片 onDragStart（687-691）设置 effectAllowed 与 `setData("text/plain", c.id)`，分类卡片 onDragStart（909-912）只有 stopPropagation 与 setDraggingClusterId。
- 影响: Firefox 要求 dragstart 调用 setData 才启动 HTML5 拖拽，分类卡片无法拖到其他分类或未分配池。
- 建议: 两处统一设置 `effectAllowed="move"` 与 `setData("text/plain", c.id)`。

### [P2] [COR(54)] [已修复] 将条件操作符切换为 regex 时未校验无效正则，非法规则被直接提交
- 位置: src/components/rules/RuleInspectorBody.tsx:1426
- 现状: handleConditionOperatorChange 只以 `` [`conditions[${index}].operator`] `` 作为 pathPrefixes 调用 commitCandidate，丢弃返回值；非法正则错误路径是 conditions[i].value（ruleValidation.ts:159-165），被 getRuleFieldErrors 过滤。
- 影响: 切换为 regex 且正则非法时规则仍被 commitRuleReplace 写入并压栈，之后 liveIssues 才显示错误，evaluateCondition 捕获异常返回 false，规则静默永不命中。
- 建议: 操作符变更时用 `` [`conditions[${index}]`] `` 或整条规则校验，失败不提交并提示错误。

### [P2] [COR(55)] [已修复] 规则编辑器关闭即丢弃未保存修改，无脏检查确认
- 位置: src/components/rules/RuleEditorModal.tsx:186
- 现状: Dialog onOpenChange 关闭即 onClose，X/取消按钮直接 onClose；ui/dialog.tsx 默认 closeOnInteractOutside/closeOnEscape 为 true，draft 仅局部 state 无 dirty 判断，AIRulesChatModal.tsx:1813-1822 编辑草案同样丢失。
- 影响: 编辑多条条件/动作/阈值时误点遮罩、按 Esc 或点 X 即丢弃全部未提交修改，AI 草案编辑也会丢失。
- 建议: 记录 draft 相对 initialRule 的 dirty 状态，关闭时 dirty 先 confirmAction 确认。

### [P2] [COR(56)] [已修复] AI 草案按同名规则“增量应用”会整体覆盖已有规则
- 位置: src/components/rules/AIRulesChatModal.tsx:679
- 现状: addSelected 按 `name.trim().toLowerCase()` 匹配同名规则，命中时用 `existing[matchIdx] = { ...rule, id: prevRule.id, ... }` 整体替换 conditions/action/scope/color/minThreshold；按钮只显示“新增 N · 更新 M”计数，不展示 diff。
- 影响: 用户手工维护的同名规则可能在只看到计数时被 AI 草案整体覆盖（仅能靠撤销恢复）。
- 建议: 应用前列出将被覆盖的规则名与字段 diff 并要求确认，或同名默认合并条件（保留 AI 更新动作/作用域时需显式确认）。

### [P2] [COR(57)] [已修复] “AI 标签建组”第一阶段忽略用户聚类策略、标签耦合先验和作用范围
- 位置: src/components/process/ProcessPage.tsx:631
- 现状: `fullClusterReport = clusterSnapshotTabs(allTabs, panels, granularity)` 未传 effectiveTopicTags 与 clusterPolicy；refineMicroClustersWithAI（641-646）与 extractRefinePriors（651）未传 topicTagsByTab/protectHubDomains；phase1、countUntaggedEligibleTabs、startGlobalAiTagging 均用全量 allTabs 而非 scopedTabs。
- 影响: 自定义 minClusterSize/maxClusters/pathBucketMode、标签耦合先验与当前作用范围不作用于 AI 标签建组，结果与检查器/KPI 不一致，并浪费 token。
- 建议: 用 scopedTabs、effectiveTopicTags、clusterPolicy 构造报告并补齐 topicTagsByTab/protectHubDomains；若需全局打标应在文案明确并让 DIFF 范围一致。

### [P2] [COR(58)] [已修复] 切换聚拢粒度会静默重置“结构保护”开关，恢复默认未重置耦合开关
- 位置: src/components/process/ProcessPage.tsx:165
- 现状: setClusterGranularity 与 ClusterSettingsModal.tsx:278 预设切换直接写入 `{ ...CLUSTER_POLICY_PRESETS[g] }`，预设把 protectGroupSubtrees/protectTreeSubtrees 硬编码 true；AIPage.tsx:371 同样；ClusterSettingsModal.tsx:183 handleResetDefaults 未重置 onChangeClusterCoupling。
- 影响: 用户关闭“结构保护”后切换粗略/均衡/精细会被重置回 true，折叠组/子树意外被拆开；恢复默认后耦合先验仍保持关闭。
- 建议: 抽取 applyGranularityPreset 保留 protectGroupSubtrees/protectTreeSubtrees，三处统一使用；handleResetDefaults 补 onChangeClusterCoupling(true)。

### [P2] [COR(59)] [已修复] 检查器内的 AI 精炼在请求返回后未校验快照/范围/粒度是否变化
- 位置: src/components/process/ProcessPage.tsx:1491
- 现状: onRunAIRefine 在 await refineMicroClustersWithAI 后直接把 plan.names 写入 processRefineNames，未校验 rawSnapshot/scopeKey/clusterReport，也未传 signal；精炼中粒度 SegmentGroup 仍可切换。
- 影响: 请求期间改范围/粒度或导入/撤销快照，plan.names 会按 c1..cn 错配到新簇，且无法取消，浪费 AI 调用。
- 建议: 复用 handleRunAIClusterRefine 的校验与 AbortController，await 后比较 scopeKey/rawSnapshot/报告版本，不匹配则丢弃并提示。

### [P2] [COR(60)] [已修复] 应用变更时同步写入的 AI 标签不进入撤销栈，撤销无法完整回滚
- 位置: src/components/process/ProcessPage.tsx:532
- 现状: 应用变更时先 applySnapshotUpdate(diffResults.newSnapshot, "执行处理中心变更") 再 mergeAiTabTags(tagPatch)；undoStack 只保存 SideberySnapshot，DiffHopupModal 承诺“支持随时撤销回滚”。
- 影响: 撤销后树结构回滚但 aiTabTags 保留新增标签，后续打标/建组/耦合先验基于残留标签，状态不一致。
- 建议: undoStack 保存 `{ snapshot, tagsPatch }` 或前后 aiTabTags，undo/redo 一并恢复；或在 UI 明确标签同步不可随撤销回滚。

### [P2] [COR(61)] [已修复] 批量删除无确认且无就近撤销入口
- 位置: src/components/editor/BatchBar.tsx:120
- 现状: “删除”按钮直接 `onClick={deleteSelected}`，紧邻固定/解固；deleteSelected（useSnapshotStore.ts:875-902）无 confirmAction、无带撤销的 toast，仅压入 undoStack。
- 影响: 一次误点批量移除所选标签并清空选择，撤销按钮在工具栏不显眼，误触成本高。
- 建议: 删除前 confirmAction（显示待删数量），或删除后 toast 提供“撤销”操作；配合裁剪隐藏选中项降低误删范围。

### [P2] [COR(62)] [已修复] 清空 AI 标签为即时不可逆操作，无确认且打标进行中仍可触发
- 位置: src/components/editor/WorkbenchSettingsModal.tsx:306
- 现状: clearAiTabTags 直接 `set({ aiTabTags: {}, aiTagFilter: null })`（useSnapshotStore.ts:728）不入 undoStack；WorkbenchSettingsModal.tsx:306、SettingsPage.tsx:2460、WorkbenchFilterModal.tsx:211 均无确认；后两者未检查 aiTaggingTask.isRunning。
- 影响: 误点即丢失全部 AI 打标结果且无法撤销；打标进行中清空后下一批进度又会写回部分标签。
- 建议: 清空前 confirmAction（destructive，显示标签页数）；打标运行时禁用或先中止再确认清空。
- 关闭说明: 设置页“清空打标”入口由后续补丁补齐（合并 `866c25d`）：先经 destructive `confirmAction` 显示已打标页数，打标运行中不可触发。

### [P2] [COR(63)] [已修复] 关闭“AI 标签页打标”开关后，打标进行中无法再点击按钮中止
- 位置: src/components/editor/WorkbenchSettingsModal.tsx:269
- 现状: 打标按钮 `disabled={!taggingConfig.enabled || !rawSnapshot || allTabs.length === 0}`，而启用开关在打标期间未禁用；isTagging 时按钮文案为“点击中止”。
- 影响: 打标中关闭开关后按钮立即变灰，无法从设置弹窗中止正在消耗额度的批量任务；SettingsPage.tsx:2418-2424 同样。
- 建议: disabled 改为 `(!isTagging && !taggingConfig.enabled) || !rawSnapshot || allTabs.length === 0`，确保中止入口始终可用。
- 关闭说明: 设置页入口由后续补丁补齐（合并 `866c25d`）：中止按钮 disabled 仅在未打标且开关关闭时生效，打标中关闭开关仍可中止。

### [P2] [COR(64)] [已修复] 侧栏会话行存在 button 嵌套 button 的非法交互结构
- 位置: src/components/layout/AppSidebar.tsx:541
- 现状: 会话整行是 Button（456），内部 span（541）又渲染保存/编辑/删除多个 Button（544/558/573）。
- 影响: button 嵌套 button 属非法 HTML，React 19 dev 会告警，键盘焦点、点击与读屏语义不可靠。
- 建议: 外层改为 div/li，标题区独立 button 负责切换会话，编辑/删除按钮作为同级元素。

### [P2] [COR(65)] [已修复] ConfigImportModal 重新选择文件后，规则导入仍使用最初的 source
- 位置: src/components/settings/ConfigImportModal.tsx:598
- 现状: 传给 RuleImportModal 的是 props `source={{ name: source.fileName, json: source.raw }}`，而 handleReplaceFile（77-85）只更新 activeSource，预览与文件名基于 activeSource。
- 影响: 重新选择正确规则文件后界面预览是新文件，点“打开规则导入”实际导入的仍是旧文件。
- 建议: 改为 `source={{ name: activeSource.fileName, json: activeSource.raw }}`，关闭时重置状态。

### [P2] [COR(66)] [已修复] 新增/删除供应商后设置页 availableModels 仍是旧供应商列表，模型下拉混入错误模型
- 位置: src/components/settings/SettingsPage.tsx:284
- 现状: availableModels 仅在初始化与 handleSelectProvider 更新；AddProviderModal 调 addCustomProvider 直接切 provider（useConfigStore.ts:598），deleteCustomProvider 也直接切换，均不经过 handleSelectProvider；1869 行把旧 availableModels 作为 extraModels 合并。
- 影响: 新增并自动切换供应商后模型下拉显示上一个供应商模型，点选会写入错误模型标识符；删除当前供应商后同样残留。
- 建议: 从 getProviderMeta + cachedModels[slot] 派生模型列表，或 effect 监听 aiConfig.provider/type 重置。

### [P2] [COR(67)] [已修复] 设置页“清除缓存”确认文案遗漏 AI 对话历史且“Cookie 缓存”表述不准确
- 位置: src/components/settings/SettingsPage.tsx:433
- 现状: 确认文案只写“清除导入的标签和编辑记录…清除本地 Cookie 缓存”，clearAllCache（useSnapshotStore.ts:1541-1549）还清空 aiChatMessages/aiChatSessions/activeChatSessionId/proportionReport/undoStack/redoStack。
- 影响: 用户以为仅清标签/编辑记录，实际永久删除全部 AI 对话历史、分析报告与撤销栈。
- 建议: 复用 SnapshotFileHopupModal.tsx:326 的文案，明确列出清空项，移除“Cookie 缓存”误导表述。

### [P2] [COR(68)] [已修复] 快照导出下载在 click 后立即 revokeObjectURL，Firefox/Safari 可能取消下载
- 位置: src/components/layout/SnapshotFileHopupModal.tsx:74
- 现状: downloadTextFile 在 `a.click()` 后同步 removeChild + `URL.revokeObjectURL(url)`；同仓库 ConfigExportModal.tsx:41、CredentialBackupModal.tsx:51 均延迟 1000ms 释放，AIMergeReportModal.tsx:355/378 同样同步释放。
- 影响: Firefox/Safari 可能尚未开始下载即撤销 blob URL，导致下载失败或空文件。
- 建议: 统一 `setTimeout(() => URL.revokeObjectURL(url), 1000)`，并修复 AIMergeReportModal 两处。

### [P2] [COR(69)] [已修复] 快照文件弹窗的“仅指定面板”导出状态不随弹窗/快照重置，旧面板 ID 无法取消
- 位置: src/components/layout/SnapshotFileHopupModal.tsx:120
- 现状: 打开重置 effect（120-129）不重置 scopeMode/selectedPanelIds/dedupOnExport/compactJson；导入新快照后旧面板 ID 仍在，UI 只渲染当前 panelStats 按钮，旧 ID 无法取消；1145 行仅在 length===0 时初始化。
- 影响: 之前选“仅指定面板”后导入另一快照，导出预览为 0 有效标签且旧 ID 看不到也删不掉。
- 建议: isOpen 或 fileName/rawSnapshot 变化时重置这些状态；selectedPanelIds 与当前 panelStats 取交集后再用于 buildFilteredExportSnapshot。

### [P2] [COR(70)] [已修复] aiProcessedCache 应用后不清理且不持久化，处理中心 AI 步骤既可重复应用旧方案又会在刷新后消失
- 位置: src/components/ai/AIDiffModal.tsx:229
- 现状: handleDirectApply 与 ProcessPage.handleConfirmApply（519-542）applySnapshotUpdate 后未清理 aiProcessedCache；applySnapshotUpdate 不置 null，ProcessPage.tsx:920 仍以 !aiProcessedCache 启用“AI 方案映射”；partialize（1556-1573）未持久化 aiProcessedCache。
- 影响: 可基于已重组快照重复套用旧 originalSnapshot/classificationMap；刷新后处理中心显示“无缓存”，已生成方案无法落地只能重新调用 AI。
- 建议: 应用成功后 setAiProcessedCache(null) 或标记已应用；如需刷新可用，仅持久化分类映射/摘要。

### [P2] [COR(71)] [已修复] 推理预算错误重试把 reasoningEffort=off 改写为 low，重新开启思考
- 位置: src/services/aiService.ts:1089
- 现状: 首次请求把 `reasoningEffort === "off"` 映射为 `"none"`（1043-1046），重试分支 `(callCfg.reasoningEffort !== "auto" || isReasoningModel ? { reasoning_effort: "low" } : {})` 对 off 仍为真并发送 `"low"`。
- 影响: 用户关闭思考后一旦上游返回 reasoning budget 错误，重试重新开启推理，增加 token 与延迟，与“关闭”设置矛盾。
- 建议: 对 off 保持 `"none"` 或不发送 reasoning_effort，仅对 low/medium/high 降级；抽取统一 resolveReasoningEffort 复用。

### [P2] [COR(72)] [已修复] AI 方案应用硬编码置顶/内置页豁免，忽略用户豁免设置
- 位置: src/services/aiArchitectEngine.ts:1033
- 现状: nonExemptTabs 用 `!isExemptUrl(t.url, t.pinned)`，urlHelper.ts:62/65-74 对 pinned/about:/moz-extension: 恒豁免；applySchemeToSnapshot options（1021-1028）与 AIPage.tsx:1544-1551 调用均无 exemptPinned/exemptInternalPages；tabClusterEngine.ts:191-194 同样硬编码。
- 影响: 全局设置“豁免固定标签/豁免浏览器内部页”对 AI 架构师无效，与规则引擎读取开关的语义不一致。
- 建议: 增加 exemptPinned/exemptInternalPages 选项并从 config 传入，统一复用 isTabEligibleForRules，让聚类、评分、应用使用同一资格集合。
- 关闭说明: AI 架构师页、模型设置弹层与聚类/方案引擎统一接受豁免设置（`exemptPinned`/`exemptInternalPages`）并复用 `isTabEligibleForRules`；ProcessPage/diffEngine/useSnapshotStore 等本地聚类调用仍沿用默认豁免（行为不变）。

### [P2] [COR(73)] [已修复] buildTabTree 对重复 id 与 parentId 环无防护，会静默丢标签或重复挂载子树
- 位置: src/services/snapshotParser.ts:234
- 现状: `buildTabTree` 先用 `nodeMap.set` 建索引，重复 id 时后写入的节点覆盖前者；第二个循环对每个 tab 都执行 `nodeMap.get(stringId)`，两份同 id 标签会拿到同一个节点对象并各自 push 一次，先创建的节点则永远不进入树。`parentId === 自身` 或 A↔B 互为父级时会形成环：环内节点都挂到对方 children，没有任何一个进入 rootNodes，整段子树从树/导出中消失。
- 影响: 损坏或旧版快照可静默丢失标签或重复导出同一子树；`flattenTabTree` 的数量与原始 tabs 不一致，后续 diff/规则/导出都会基于错误的树。
- 建议: 建索引时检测重复 id（保留首个或按规则合并）并记录警告；解析 parentId 时拒绝 `parentId === id`，用 visited 集合做祖先环检测，命中环时把节点提升为根并清空 parentId/lvl；补充环与重复 id 的解析测试。

### [P2] [COR(74)] [已修复] deduplicateTreeNodes 丢弃重复父节点时连同整棵子树一起删除，且 removedCount 不计子节点
- 位置: src/services/treeOperations.ts:587
- 现状: 非分组节点判定为重复后直接 `continue`，`processList(node.children)` 不会执行；其子节点即使 URL 唯一也一并消失，`removedCount += 1` 只统计父节点，子节点既不进入 `seenUrls` 也不计入删除数。`autoCleanEmptyGroups` 只处理空分组，不会救回这些子标签。
- 影响: “去重”可能静默删除一整支不重复的标签，导出/应用后数据缺失；界面显示的删除数量低于实际丢失数量，用户难以察觉。
- 建议: 删除重复父节点前先处理其子树：把唯一子节点提升到当前层（或重挂到保留下来的同 URL 节点），仅真正丢弃重复节点本身；`removedCount` 统计所有被丢弃的后代；补充“重复父节点带唯一子节点”的测试。

### [P3] [COR(75)] compareSnapshotsBaseline 的变更判定漏掉 parentId，仅改变父级时误报无变化
- 位置: src/services/snapshotDataService.ts:295
- 现状: compareSnapshotsBaseline 只比较 id/panelId/lvl，未比较 parentId；diffSummary.ts:12、DiffHopupModal.tsx:96、diffEngine.ts:466 均包含 parentId。
- 影响: 仅把标签从父节点 A 移到同层父节点 B 时 hasChanges=false，覆盖确认与“还原至最初原件”误判无修改。
- 建议: 加入 `String(cur.parentId ?? -1) !== String(t.parentId ?? -1)`，并统一 String(id) 比较。

### [P3] [COR(76)] parseAIRulesFromResponse 不识别 {rules:[...]} 包装且首个可解析候选校验失败后不再尝试其他候选
- 位置: src/services/ruleEngine.ts:637
- 现状: `if (!Array.isArray(parsed)) continue` 跳过 `{rules:[...]}`；找到第一个可解析数组即 validateRules 并返回，校验失败不再尝试后续候选；nakedArray 正则贪婪。
- 影响: 常见 `{rules:[...]}` 包装或先出现无效示例数组时可能误报“未能解析出规则 JSON”，有效规则被截断。
- 建议: 同时接受顶层数组与 parsed.rules；候选校验失败记录 issues 继续尝试其余候选，全部失败汇总 validationIssues；修正贪婪正则。

### [P3] [COR(77)] 方案自修复吞掉 AbortError 且会把修复结果套用到无错误方案
- 位置: src/services/schemeRepairService.ts:210
- 现状: catch 无差别返回“修复失败”吞掉异常；185-188 对全部 schemes 取 byId 或 parsed[idx]，包括原本无错误方案，190-191 只比较全局 `errorsAfter < errorsBefore`。
- 影响: 模型可能修好错误方案同时改坏正确方案仍通过；AbortError 无法区分（当前调用方未传 signal，属潜在路径）。
- 建议: 先重抛 AbortError；只合并 errorEntries 中 schemeId 的结果，并逐方案校验错误数不增加，未出错方案保持原对象。

### [P3] [COR(78)] 配置备份导入先写入非规则分区再校验规则，出错时已产生不可撤销的部分修改
- 位置: src/store/configBackupActions.ts:119
- 现状: importConfigJSON 先 setState(plan.patch) 写入非规则分区，再在 125-139 校验 rules 并收集 rulesPlan.errors；ok 由 errors.length===0 决定。当前 UI 走 ConfigImportModal 预校验路径，此函数暂未调用。
- 影响: 若调用该路径且规则有错，返回失败但主题/UI/AI/提示词等已写入并持久化，无撤销入口。
- 建议: 先完成全部分区 normalize/validate，仅在 errors.length===0 时一次性 setState；或返回已应用分区并支持回滚。

### [P3] [COR(79)] Bento 区的预设按钮在“AI 聚拢”模式下仍静默执行本地聚拢
- 位置: src/components/process/ProcessPage.tsx:1160
- 现状: Bento 预设按钮 onRunPreset 直接 runDiffComputation(preset.steps)，绕过 runPipeline 中 `clusterMode === "ai"` 分支；预设 steps 均 enableAI:false/enableLocalCluster:true；切换 clusterMode 未清 activePresetId，弹窗 selectPipelinePreset 会强制 clusterMode="local"。
- 影响: 切到 AI 聚拢后点一键预设仍静默执行本地聚类，模式提示与行为不一致，弹窗高亮错位。
- 建议: 预设统一走 runPipeline 或传入 clusterMode；切换 clusterMode 同步清理/更新 activePresetId。

### [P3] [COR(80)] [已修复] “建为分组”在没有任何标签可分组时仍提示成功
- 位置: src/components/editor/BatchBar.tsx:52
- 现状: handleConfirmGroup 无条件 `toast.success("已创建分组")` 并清空输入；groupSelectedTabs（useSnapshotStore.ts:972-978）跳过 pinned 标签，全部置顶时直接 return。
- 影响: 选中项全为置顶标签时实际未创建分组却提示成功，用户误以为操作完成。
- 建议: groupSelectedTabs 返回实际分组数量/boolean，BatchBar 按结果提示成功或警告，无有效项时保持弹层。
- 关闭说明: `groupSelectedTabs` 改为返回实际分组标签数（无选中、无快照或全部置顶时返回 0）；BatchBar 按返回值提示成功，返回 0 时 toast.warning 并保持弹层、不清空输入。

### [P3] [COR(81)] 清除本地缓存未清理规则助手对话 localStorage
- 位置: src/store/useSnapshotStore.ts:1511
- 现状: clearAllCache 只 abort AI、清 cookie、删 SNAPSHOT_STORAGE_KEY；AIRulesChatModal.tsx:84/106 使用独立 key `snapripper_rule_chat_sessions_v1` 写 localStorage，全仓无 removeItem 该 key。
- 影响: “清除本地缓存”后规则助手对话仍留在 localStorage，隐私清理不完整。
- 建议: 在 clearAllCache 中同时移除规则会话 key，并集中管理所有本地存储 key。

### [P3] [COR(82)] 浏览快照与 AI 对话明文持久化在 IndexedDB，缺少保留/加密控制
- 位置: src/store/useSnapshotStore.ts:1556
- 现状: partialize 明文持久化 rawSnapshot、initialSnapshot、aiChatMessages、aiChatSessions 到 IndexedDB，无加密/自动过期/仅本次会话开关；仅 credentialBackup.ts 对 API 凭据加密。
- 影响: 浏览历史与 AI 对话长期以明文留在浏览器 profile，其他本地进程或共享设备用户可读取。
- 建议: 提供“仅本次会话保存”或自动过期清理开关；如需持久化，明确提示存储位置与内容并考虑用户口令加密。

### [P3] [COR(83)] scope 为 panel/container 但 targetScopeId 为空时规则退化为匹配全部标签
- 位置: src/services/ruleEngine.ts:163
- 现状: `if (rule.scope === "panel" && rule.targetScopeId && tab.panelId !== rule.targetScopeId) return false`，container 同理；targetScopeId 为空时作用域过滤被跳过。
- 影响: 旧数据或 RuleEditorModal.tsx:295-300 切换 scope 置空 targetScopeId 时，规则退化为匹配全部面板/容器，liveMatches 预览显示全量命中。
- 建议: scope !== "all" 且目标 ID 为空时直接返回 false 或视为无效规则；normalize/加载时清理非法作用域。

### [P3] [COR(84)] applyRulesToTreeNodes 对 decisions 中的规则使用非空断言，缺少防御性检查
- 位置: src/services/ruleEngine.ts:519
- 现状: `ruleBuckets.get(rule.id)!.nodes.push(node)` 使用非空断言；ruleBuckets 仅由 enabled 规则初始化（482-492），decisions 为外部传入参数。
- 影响: 外部传入 decisions 引用停用/不存在规则时抛 TypeError 中断整次处理；当前唯一生产调用方同源，属防御性问题。
- 建议: 改为取 bucket 判空，缺失时 `unassignedNodes.push(node)` 并 continue，或入口过滤 decisions。

### [P3] [COR(85)] applySchemeToSnapshot 的 summary 把豁免/固定/分组头标签计入未分类
- 位置: src/services/aiArchitectEngine.ts:1229
- 现状: summary 用 `total = tabs.length`、`uncategorizedCount = total - classificationMap.size`；tabs 含 pinned、about:/moz-extension: 与 Sidebery group 头，这些在 1033 与 tabClusterEngine.ts:191-194 已被排除。
- 影响: AIDiffModal 覆盖率分母被抬高、“保持原位”数量显著放大，看起来像方案遗漏大量页面。
- 建议: 以 nonExemptTabs 或过滤 synthetic header 后的集合计算 total，或单独返回 exemptCount/headerCount。

### [P3] [COR(86)] parseRefinePlan 只取第一个代码块，回复含多个代码块时解析失败
- 位置: src/services/aiClusterRefineService.ts:194
- 现状: `text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)?.[1] ?? text` 只取第一个代码块；extractSchemesFromAIResponse 则从最后一个 fence 向前尝试。
- 影响: 回复先回显示例/输入 JSON、末尾才给结果时解析到错误对象并抛“精炼结果格式无效”，可用结果被丢弃。
- 建议: 抽出末尾优先遍历代码块并尝试解析+修复的公共逻辑；失败时返回可操作错误并保留原文。

### [P3] [COR(87)] isActiveModel / getOrderedModelsForSlot 忽略按槽位保存的 models[slot]，与实际请求模型不一致
- 位置: src/services/aiService.ts:191
- 现状: isActiveModel 用 `config.model || meta.model`，getOrderedModelsForSlot（207）的 currentModel 也取 config.model；resolveModel（169-185）优先 config.models[slot]。
- 影响: 导入缺少当前槽位 models 条目的 AI 配置后，实际请求用槽位旧模型，而模型下拉高亮/置顶排序显示新模型。
- 建议: 抽出与 resolveModel 一致的槽位模型解析函数，isActiveModel 与 getOrderedModelsForSlot 共用。

### [P3] [COR(88)] aiUsageStats 持久化跨天不归一化，UI 显示昨日调用计数
- 位置: src/store/useConfigStore.ts:443
- 现状: recordAIUsage 仅在新调用时比较 `prev.date === today` 重置 callsToday；AICallLimitsPanel.tsx:230 与 SettingsPage.tsx:2343 直接读 aiUsageStats.callsToday，不检查 date。
- 影响: 跨午夜后且未发起新调用前，设置页与限额面板显示昨天调用数/Token。
- 建议: 提供 getTodayAIUsage 选择器，date 不匹配返回零值，UI 统一使用。

### [P3] [COR(89)] Diff 树用 `group_` ID 前缀判断“新建分组”，会误高亮已有分组
- 位置: src/components/process/DiffHopupModal.tsx:912
- 现状: `isNewlyAddedGroup = !isBefore && isGroup && node.id.startsWith("group_")`；本应用生成的组 ID 均为 group_*，导出再导入保留原 ID。
- 影响: 原有未变化分组在“处理后”树被误标绿色“新增”，误导用户。
- 建议: 传入 originalIds/newGroupIds 集合，用 `!originalIds.has(node.id)` 判断，与 panelSummaries 一致。

### [P3] [COR(90)] 微簇检查器使用未定义的 `sr-spin` 类，加载图标不旋转；清空搜索按钮无名称
- 位置: src/components/process/MicroClusterInspectorModal.tsx:218
- 现状: 加载图标用 `className="sr-spin"`，globals.css 仅定义 `@keyframes sr-spin` 与 `.animate-spin`；266-280 清空搜索按钮只有 X 图标，无 aria-label/title。
- 影响: AI 精炼时旋转指示器静止，用户难判断运行状态；清空按钮对读屏无名称。
- 建议: 改为 `className="animate-spin"`；清空按钮补 `aria-label="清空搜索"`，清空后焦点还给输入框。

### [P3] [COR(91)] action=exempt 规则被统计为生效命中，与真实应用语义不一致（待确认）
- 位置: src/services/ruleEngine.ts:349
- 现状: previewRulesOnTabs 对 exempt 规则同样 `claimedByRuleIdx[tabIdx] = rIdx; effectiveHits++`（347-349），collectRuleHitDetails（431）标 `status: "effective"`；applyRulesToTreeNodes（515-517）对 exempt 只放回 unassignedNodes，不建组且 matchedCount 不加。
- 影响: 列表/命中详情/RulesPage totalEffectiveHits 显示大量“生效命中”，用户可能误以为这些标签被建组；effectiveHits 定义本身是“被规则认领且未被抢占”，是否算 bug 取决于产品口径。
- 建议: 若“生效”仅代表建组/移动，则为 exempt 增加独立 exemptedHits/`status: "exempt"` 与“跳过保护”徽标；否则在 UI 明确标注认领/遮蔽语义。

### [P3] [COR(92)] 旧打标任务 finally 无条件重置 aiTaggingTask，可能覆盖新任务状态（待确认）
- 位置: src/store/useSnapshotStore.ts:845
- 现状: finally 中仅对 controller 判等后置空 activeAiTaggingController，随后无条件 `set({ aiTaggingTask: DEFAULT_AI_TAGGING_TASK })`，无 epoch 校验。
- 影响: 任务 A 被 loadSnapshot abort 后，用户立即启动任务 B，A 的 finally 若晚于 B 启动会把 B 的 isRunning/进度清空，允许并发启动 C；当前 abort 传播较快，竞态窗口较窄。
- 建议: finally 仅在 `aiTaggingSnapshotEpoch === runEpoch` 且 `activeAiTaggingController === controller` 时重置任务状态。

### [P3] [COR(93)] [已修复] 筛选弹窗的统计口径与当前视图不一致：未命中数按全量树、重复 URL 按集合数
- 位置: src/components/editor/WorkbenchFilterModal.tsx:49
- 现状: `unmatchedCount` 对 `flattenTabTree(rootNodes)` 全量过滤（49-55 行），未套用面板/容器/搜索等当前筛选；重复 URL 开关直接显示 `duplicateUrls.size`（287 行），是去重后的 URL 数量而非重复标签数，且与 WorkbenchView 的过滤口径不同。
- 影响: 用户看到的“仅显示规则未命中 (N)”和“仅显示重复 URL (N)”与实际切换后可见的行数不一致，容易误判清理规模。
- 建议: 从 WorkbenchView 已计算的 scoped/filtered tabs 派生这两个计数，重复项改用标签数（排除 pinned/exempt 的口径与 diff 一致）；或至少把“N 个 URL / M 个标签”拆开显示。
- 关闭说明: 统计已改为基于当前面板/容器/搜索筛选后的 `scopedTabs` 计算；重复标签开关同时展示实际重复页数与去重 URL 组数（`M 页 / N 组`）。

## 安全

### [P0] [SEC(1)] [已修复] AI 代理接口存在 SSRF：仅黑名单两个主机名即可转发任意 URL 与请求头
- 位置: src/app/api/ai/proxy/route.ts:33
- 现状: `BLOCKED_HOSTS` 只有 `169.254.169.254` 与 `metadata.google.internal`，第 33 行仅做 hostname 精确字符串比较。未拦截 `localhost`、`127.0.0.1`、私网段、链路本地地址、IPv6 映射地址，也不拦截尾点写法（`169.254.169.254.`）；`fetch` 未指定 `redirect: "manual"`，默认跟随重定向，可用跳转绕过黑名单。第 40 行只过滤 `host`、`content-length`、`origin`、`referer`，`Cookie`、`Authorization` 等请求头可任意透传；路由无 Origin/CSRF 校验，仓库也无 middleware 或鉴权。
- 影响: 攻击者可借代理访问内网服务与云元数据接口，构成 SSRF/开放代理；跨源网页虽因响应无 CORS 头通常读不到结果，但 `text/plain` 请求可免预检触发盲 SSRF，公开部署或服务端调用时可完整读取内网响应。
- 建议: 解析 DNS 后拒绝回环、私网、链路本地及 IPv6 映射地址；改用 `redirect: "manual"` 逐跳校验重定向；仅允许必要的方法与请求头白名单；增加同源 Origin 校验或一次性令牌，或限制为仅代理已配置的供应商域名。

### [P1] [SEC(2)] [已修复] Gemini API Key 拼进 URL 查询串，并经错误消息持久化到聊天记录
- 位置: src/services/aiService.ts:83
- 现状: `normalizeGeminiEndpoint` 返回 `${path}${sep}key=${encodeURIComponent(apiKey)}`（第 81-84 行），`sendAIConversationRequest` 在 890-902 行生成含 key 的端点赋给 `currentEndpoint`，同时另设了 `x-goog-api-key` 头，query 中的密钥属多余暴露。网络异常时 1225-1226 行抛出 `无法连接到 AI 服务端点 (${currentEndpoint || baseUrl})...`；`AIPage.tsx` 1317、1338 行把 `err.message` 写入聊天 `text`/`thinkingTrace`，经 `useSnapshotStore.ts` 1566 行 `partialize` 持久化到 IndexedDB，后续 1114-1120 行还会把该文本再次发给模型供应商。
- 影响: 密钥出现在代理请求 URL、浏览器网络记录、服务端日志及错误消息中，并被写入持久化的聊天记录，扩大泄露面。
- 建议: 删除 URL 中的 `key` 参数，统一只用 `x-goog-api-key` 头；错误消息进入 UI 或持久化前统一脱敏（移除 query、userinfo 与令牌），不要直接保存原始 `err.message`。

### [P1] [SEC(3)] [已修复] 配置备份导入可在保留本机密钥的同时把端点重定向到攻击者地址
- 位置: src/services/configBackup.ts:1114
- 现状: `normalizeConfigSections` 对非官方 AI 端点只生成 warning（`baseURL` 在 830-834 行、`baseURLs` 在 757-760 行、`customProviders` 在 806-809 行均仅 `warnings.push`）。`applyConfigSections` 1111-1125 行在保留 `...aiConfig`（含 `apiKeys`/`apiKey`）的同时覆盖 `provider`、`type`、`baseURL`、`baseURLs`、`customProviders`；`ConfigImportModal.tsx` 106-108 行 `canApply` 仅判断 `preview.errors.length === 0`，563-565 行仍提示“本机 API 密钥不会被文件覆盖”，warning 不阻断导入。`aiService.ts` 140-164 行按槽位取现有密钥并使用导入后的 `baseURL` 发请求。
- 影响: 恶意或不可信配置备份可在不覆盖密钥的前提下，把当前 provider 的端点指向攻击者地址并保留本机密钥，下一次 AI 请求即把已有密钥发送给攻击者；AI 分区摘要（`sectionSummary` 1239-1245 行）也不展示端点，进一步弱化提示。
- 建议: 导入时若涉及已有密钥槽位的端点发生变化，要求显式确认或清空/隔离对应密钥；拒绝非 https 端点（本地地址单独白名单）；把涉及密钥的端点变更从 warning 提升为阻断项，并修正 UI 文案。

### [P1] [SEC(4)] [已修复] 所有标签页 favicon 均请求 Google，向第三方泄露完整浏览域名
- 位置: src/components/editor/TabTreeView.tsx:383
- 现状: `TabTreeView.tsx:383` 对每行调用 `getFaviconUrl(node.tab.url, node.tab.favIconUrl)`，`urlHelper.ts:104-109` 在 `customFavIcon` 非 http 时一律返回 `https://www.google.com/s2/favicons?domain=${domain}&sz=32`，第 502 行以 `<img src={favicon}>` 渲染。`snapshotParser.ts` 两种解析分支（130-143、170-183 行）构造 `SideberyTab` 时均未保留 `favIconUrl`，全仓无代码赋值该字段，故 `customFavIcon` 恒为 undefined；`chrome:`、`moz-extension:` 等协议仍会生成 URL（仅 `about:` 因 `extractDomain` 被跳过）。未发现开关或文档说明。
- 影响: 打开快照后每个可见标签的域名（含内网/本地域名）都会作为请求参数发送给 Google，泄露用户浏览历史；滚动时新进入视口的行持续产生请求，离线时全部退化为 `onError` 隐藏。
- 建议: 移除 Google 远程 favicon 服务，改用本地占位/首字母头像或快照内已有图标；如保留第三方服务应做成显式开关并跳过 group/about/内部页；同时让解析器保留 `favIconUrl`，仅允许 `data:image/...` 或受信任同源资源，禁止私网地址。

### [P2] [SEC(5)] [已修复] API 密钥以明文持久化在 localStorage，且全局与槽位重复保存
- 位置: src/store/useConfigStore.ts:876（密钥字段见 987-998）
- 现状: `useConfigStore.ts:875-877` 的 persist 只有 `name: "snapripper_config_storage_v9"` 与 merge，没有 `partialize`、加密或迁移逻辑；`aiConfig.apiKey` 与 `aiConfig.apiKeys` 同属 state（375-379、987-998 行）并被 JSON 序列化进同源 localStorage。项目已有的 AES-GCM/PBKDF2 能力（`types/backup.ts:192-203`）只用于导出文件。
- 影响: 任何同源 XSS、恶意扩展或能读取浏览器配置文件的本地程序都可一次性取得全部明文密钥；用户可能误以为密钥受加密备份保护。
- 建议: 将密钥池从配置持久化中剥离到独立的加密存储（复用现有 AES-GCM/PBKDF2 或 WebCrypto 派生密钥），或在 persist 中通过 `partialize` 剥离密钥字段；只保留当前槽位，避免 `apiKey` 与 `apiKeys` 双写。
- 关闭说明: 采用持久化剥离方案：`partialize` 不再把 `aiConfig.apiKeys`/`aiConfig.apiKey` 写入 localStorage，刷新后需重新输入密钥或通过加密凭据备份恢复；旧版本遗留的明文数据会在后续持久化写入时被剥离后的状态覆盖。

### [P2] [SEC(6)] [已修复] 规则正则只校验语法与长度，灾难性回溯可阻塞主线程
- 位置: src/services/ruleEngine.ts:122
- 现状: `ruleValidation.ts:159-166` 对 regex 仅检查长度（`MAX_REGEX_LENGTH = 1000`，第 40 行）与 `try { new RegExp(condition.value.trim(), "i"); }`，不做任何回溯风险检查；`ruleEngine.ts:120-123` 的 `evaluateCondition` 每次评估都 `new RegExp(rawVal, "i")` 后 `re.test(haystack)`（并对 `secondaryUrl` 再 test 一次），无编译缓存。`domainMergeEngine.ts:100` 的 custom 正则同样无防护。输入来源包括 AI 生成规则（`AIRulesChatModal.tsx:572`）与规则 JSON 导入（`parseRulesImport`）。
- 影响: `(a+)+$` 一类嵌套量词正则可通过校验，在预览/分组/diff 热路径按“标签×规则”反复执行，`MAX_RULES_COUNT = 2000` 进一步放大，可导致主线程长时间卡死；重复编译正则本身也是明显性能浪费。
- 建议: 校验阶段拒绝明显危险模式（嵌套量词、反向引用等启发式规则）并收紧长度上限；运行时预编译并缓存正则；对可疑模式放入 Web Worker 执行或加超时/步数保护。

### [P2] [SEC(7)] [已修复] 凭据备份允许单字符弱密码，且导入时先读完整文件再校验 5MB 限制
- 位置: src/services/credentialBackup.ts:228
- 现状: `encryptCredentials` 仅检查 `if (!password) throw new Error("请输入备份密码")`，无最小长度或强度校验；`CredentialBackupModal.tsx:89-97` 的强度提示（“偏弱”）仅为展示文本，130-131 行 `canExport` 与 153-165 行 `handleExport` 只要求非空且两次一致，单字符密码即可导出全部 API 密钥（PBKDF2 210,000 次迭代对弱密码仍可离线快速穷举）。导入路径 188 行 `await file.text()` 发生在 `parseCredentialBackupJson`（`credentialBackup.ts:145` 才检查 5MB）之前，`ConfigImportModal.tsx:80` 的重新选择/拖拽路径同样先 `file.text()`。
- 影响: 弱密码几乎无法抵御离线爆破，备份文件等同明文；超大文件在大小校验前被完整读入内存，可能造成页面卡顿或内存压力。
- 建议: 在 `encryptCredentials` 与导出按钮同时强制最低长度（如 ≥8~12 位）并拒绝“偏弱”档，提供随机密码生成；读取前先检查 `file.size` 上限，再调用 `file.text()`，配置导入同样处理。

### [P2] [SEC(8)] [已修复] 新增供应商表单在输入 URL 后自动把 API Key 发往任意地址
- 位置: src/components/ai/AddProviderModal.tsx:174
- 现状: `AddProviderModal.tsx:157-178` 只要 `baseUrl` 匹配 `/^https?:\/\/.+/i` 且 `apiKey` 非空（或 localhost），就在 650ms 后自动调用 `runFetchModels`，无用户显式确认；`fetchAvailableModels` 会把 Key 放入 `x-api-key`/`Authorization`（`aiService.ts:1292-1296`）、`x-goog-api-key`（1322 行）或 `Authorization: Bearer`（1347-1349 行）发往该地址。远程地址允许 `http://` 明文，anthropic 协议对非 anthropic.com 地址还会额外附加 Bearer 头。
- 影响: 用户输入或粘贴自定义 Base URL 与密钥后，在点击“添加”前密钥已被自动发往该主机；URL 拼写错误、被诱导粘贴或先填 Key 后改 URL 都可能把密钥发给非预期服务，明文 HTTP 下更会被旁路读取。
- 建议: 改为用户显式点击“获取模型”才携带密钥请求；自动获取仅限官方域名或本地地址，非官方地址需先保存/二次确认，并强制 HTTPS。

### [P2] [SEC(9)] [已修复] 打开快照标签页未限制协议，window.open 可接收 javascript:/data: 等 URL
- 位置: src/components/ai/SchemeCard.tsx:1365
- 现状: `SchemeCard.tsx:1365`、`TabTreeView.tsx:393-396`、`MicroClusterInspectorModal.tsx:597` 均直接 `window.open(tab.url, "_blank", "noopener,noreferrer")`，未做协议校验。导入链路 `snapshotParser.ts` 在 136、176、308 行直接透传 `t.url || ""`，`validateSnapshotData`（12-19 行）只检查 windows/tabs 结构，无协议白名单；`urlHelper.ts:72` 的 `isExemptUrl` 甚至把 `javascript:` 当作豁免 URL。
- 影响: 恶意或异常快照可包含 `javascript:`、`data:`、`file:` 等协议，用户点击“打开”时把非预期协议交给浏览器，可能导致脚本执行、钓鱼页或本地文件访问（具体行为受现代浏览器对顶层导航的限制）。
- 建议: 在 `urlHelper` 中集中提供 `safeOpenUrl`，用 `new URL()` 解析并仅允许 `http:`/`https:`，其他协议禁用按钮或提示风险；必要时在导入快照时统一规范化/剔除非法协议。

## 性能

### [P1] [PFM(1)] [已修复] 规则匹配热路径逐标签重复标准化并重编译正则，多处调用方逐标签全量扫描规则
- 位置: src/services/ruleEngine.ts:170
- 现状: `matchTabWithRule` 每次调用都执行 `const normalized = normalizeRuleToDSL(rule);`，`evaluateCondition` 对 regex 条件每次执行 `new RegExp(rawVal, "i")`（第 122 行）。`buildWorkbenchRulePredicate` 的 onlyUnmatched 分支（第 736 行）、`buildUnmatchedSnapshotContext`（第 669 行循环内 `explainTabMatch(tab, rules)`）、`RuleEditorModal.tsx:95` 的 `liveMatches`、`AIRulesChatModal.tsx:194` 的上下文 memo、`diffEngine.ts:293/297` 都在逐标签重扫全部规则；`explainTabMatch` 用 `rules.filter(...)` 无短路。工作台 `filterTree` 与 `matchCount` 还会对每个标签求值两次。
- 影响: 复杂度 O(标签数×规则数×条件数)，且每个标签都重新分配规则对象、split 条件并 new RegExp。5000 标签×20 条含正则规则时每次搜索输入或弹窗输入产生十万级规则求值与正则编译，造成明显卡顿；规则编辑器/规则助手在任意字段输入都会触发全量标签扫描。
- 建议: 在 preview/filter/diff/编辑器入口一次性编译规则集（`normalizeRuleToDSL`、split 多值、预编译 `RegExp` 缓存到条件上），让 `matchTabWithRule`/`evaluateCondition` 接收预编译规则；`onlyUnmatched` 分支改为基于 `previewRulesOnTabs` 或一次遍历生成未命中标签 Set；`RuleEditorModal` 仅以条件/作用域字段为依赖并使用 `useDeferredValue`；`buildUnmatchedSnapshotContext` 复用 `previewRulesOnTabs` 的 `matchedIndices` 反推未命中标签。

### [P1] [PFM(2)] [已修复] zustand persist 在每次 set 时同步序列化整份快照与撤销栈写入 IndexedDB，打标每批触发全量合并与持久化
- 位置: src/store/useSnapshotStore.ts:1556
- 现状: `partialize` 包含 `rawSnapshot`、`initialSnapshot`、`undoStack.slice(-5)`、`redoStack.slice(-5)` 等；zustand v5 的 persist 在每次 `set()` 后无条件调用 `createJSONStorage` 的 `setItem`，同步执行 `JSON.stringify(newValue)`，`snapshotStorage.setItem` 直接 `idbSet` 无防抖。触发点包括 `setSearchQuery`（716）、`selectTab`（606）、`toggleExpand`（686）、`scheduleRowFlashClear`（401-407）、`updateAiGeneration`（1405-1424，AIPage 每 160ms 调用一次）。打标 `aiTaggingService.ts:711-721`（及 verify 阶段 764-775、828-839）每批回调 `tagsMap: { ...mergedTags }` 复制累计全量标签，store 的 `onProgress`（812-829）再做 `{ ...curr.aiTabTags, ...p.tagsMap }` 全量合并并 `set`，每批都触发一次整份快照持久化。
- 影响: 1000 标签快照（约 0.5–1MB）单次写入负载约 6–12 倍快照大小（MB 级）。搜索每输入一个字符、每次选中/展开、AI 流式输出约每秒 6 次都会在主线程做 MB 级 JSON.stringify 并排队 IDB 写入，造成输入卡顿、流式掉帧与写放大；打标 100 批次即 100 次全量持久化，且每批复制 O(累计标签) 对象。
- 建议: 将 `searchQuery`/`selectedIds`/`expandedIds`/`generatingAiSessions`/`aiTaggingTask` 等瞬态状态拆到非持久化 store 或从 partialize 排除；在 `snapshotStorage` 外包一层尾部防抖（500–1000ms，pagehide 时 flush）或自定义 debounced StateStorage；`undoStack`/`redoStack` 仅在真正产生快照变更时单独落盘；`onProgress` 改为传递本批新增的 `batchTags` 增量合并，并节流进度更新。

### [P1] [PFM(3)] [已修复] AI 流式输出期间每 160ms 整页重渲染，SchemeTabsGroup 重复评分且内联回调击穿 SchemeCard memo
- 位置: src/components/ai/AIPage.tsx:319
- 现状: AIPage 的 `useShallow` 选择器包含 `generatingAiSessions`、`aiTabTags`、`aiTaggingTask`（319-345），流式 flush 以 `window.setTimeout(flushStreamTrace, 160)` 节流调用 `updateAiGeneration`（1049-1052），每次新建 `generatingAiSessions` 对象；消息流 `aiChatMessages.map`（2198）未隔离；`SchemeTabsGroup`（142）未 memo，其 `useMemo` 依赖内联 `getReport`（2553），每次渲染对所有方案调用 `scoreScheme`（198-200，内部为所有 cluster/tab 构建 Map/Set 且有 `coveredClusterIds.includes` 扫描）；2547-2603 传给 `SchemeCard`（`React.memo`，SchemeCard.tsx:54）的 `getReport`/`onApply`/`onTweak`/`onChangeScheme` 等全部是新建箭头函数。后台打标每批更新 `aiTabTags`/`aiTaggingTask` 同样触发整页重渲染；此外 `useConfigStore()` 整店订阅（275）与 `useGlobalAiTaggingRunner` 整店订阅也叠加触发。
- 影响: 流式推理期间约 6Hz 整页重渲染，全部历史消息重新 map；未 memo 的 SchemeTabsGroup 每次渲染对所有方案重算 `scoreScheme`，成本约 O(S×(C+T))×6/秒；`SchemeCard` memo 失效，每张卡片（含 1400+ 行组件与 DOM 子树）反复重绘。对话越长、方案越多，输入与滚动越卡顿；打标期间同样整页抖动。
- 建议: 把 liveTrace 渲染隔离到独立叶子组件（如 `<LiveTrace sessionId=... />`）单独订阅 `generatingAiSessions`，AIPage 不再订阅该字段；`aiTaggingTask` 交由进度条子组件订阅；用 `React.memo` 包裹 `SchemeTabsGroup` 并把 `scoreScheme` 结果放入 `useMemo`（依赖 schemes/schemeReports/topicTagsByTab）；方案与消息回调用 `useCallback` 稳定或改为传 `(messageId, schemeId)` 原语由内部调用 store。

### [P1] [PFM(4)] [已修复] 设置页与骨架编辑器整店订阅配置 store，每次按键同步序列化全量配置写入 localStorage
- 位置: src/components/settings/SettingsPage.tsx:219
- 现状: `SettingsPage` 以 `} = useConfigStore();` 无 selector 订阅整个 store；提示词文本域（2282、3362）`onChange={(e) => setAIPrompt(item.key, e.target.value)}`，Base URL/模型/API Key（1717/1784/2106）逐键 `setAIConfig`；`AIModelSettingsHopup.tsx:147-150` 的 `handleSkeletonDraftChange` 在 textarea onChange（1016）逐键 `setUISettings({ aiArchitectSkeletonDraft: text, ... })`。`useConfigStore.ts:876` 的 `persist(..., { name: "snapripper_config_storage_v9", ... })` 无 `partialize`/自定义 storage，每次 `set` 都同步 `JSON.stringify` 全量配置写 localStorage；`CollapsibleSection` 子区块始终挂载，AIPage 等 26 处同样整店订阅 `useConfigStore()`。
- 影响: 在 4 个提示词文本域、API 配置或骨架编辑器每输入一个字符，就重渲染 3389 行的 SettingsPage（或 AIPage）及其全部子区块，并同步序列化包含 `aiConfig.apiKeys`、`customProviders`、`aiPrompts`、`rulesSettings`、`uiSettings` 的整份配置写入 localStorage；配置越大或低端设备输入卡顿越明显，同时阻塞主线程。
- 建议: 文本域与骨架草稿改用本地 draft state，失焦或 debounce（300–500ms）后提交 store；`useConfigStore` 的 persist 增加 debounced storage 包装；`aiArchitectSkeletonDraft` 等临时草稿移出持久化或加 `partialize`（保留 apiKeys/customProviders 等必需持久化字段）；SettingsPage 改为字段级 selector。

### [P1] [PFM(5)] [已修复] 代理响应无大小上限，SSE 流提前清除超时并丢失客户端断开信号
- 位置: src/app/api/ai/proxy/route.ts:64
- 现状: 非流式分支 `const responseText = await upstreamRes.text();`（74）未检查 `Content-Length` 也未设置字节上限；SSE 分支在返回流前 `clearTimeout(timeoutId)`（63-71），`finally` 又立即 `req.signal.removeEventListener("abort", onClientAbort)`（82-85），无流式字节计数与空闲超时。
- 影响: 异常或恶意上游返回超大响应会一次性读入内存导致 Node 进程 OOM；SSE 流可无限挂起，客户端取消不会中止上游连接，造成资源泄漏与持续计费。
- 建议: 为响应体设置最大字节数（如 10MB）并检查 `Content-Length`；流式响应通过 `TransformStream` 计数并设置最大字节与空闲超时；在流真正结束/取消前不要清除超时或移除 abort 监听，并在客户端断开时主动 abort 上游（与安全维度同类修复合并处理）。
- 关闭说明: SSE 空闲超时与客户端断开中止已由基线提交（[COR(4)]）修复；响应大小上限由第一波工单 07 关闭。

### [P2] [PFM(6)] [已修复] 命中详情逐标签重扫全部规则，且弹层一次性渲染全部命中行
- 位置: src/services/ruleEngine.ts:422
- 现状: `collectRuleHitDetails` 在循环内对每个命中标签执行 `explainTabMatch(tab, rules).matchedRule`（422），`explainTabMatch` 无短路 filter 全部规则并逐条 `normalizeRuleToDSL`、`new RegExp`；`RuleHitHopup.tsx:159-162` 每次打开/切换规则都调用，第 345 行直接 `filteredRows.map` 渲染全部行（每行 `getTabDomain` 内 `new URL`、`isDomainExcluded` 遍历规则条件），无截断、无虚拟滚动、无 memo。
- 影响: 打开宽泛规则命中详情时复杂度 O(命中数×规则数)，`MAX_RULES_COUNT=2000` 时可达百万级求值；数千命中标签时一次性渲染全部行导致弹层打开与搜索输入明显卡顿。
- 建议: 单趟计算规则优先级 owner 映射或复用 `previewRulesOnTabs` 缓存，避免每标签重扫；在 `collectRuleHitDetails` 预计算 domain；对 rows 做上限截断（如前 200 行 + 显示更多）或虚拟列表，行组件 memo 化。

### [P2] [PFM(7)] [已修复] 规则预览缓存按条件签名无限累积，草稿逐字输入持续写入 matchedIndices 并重跑预览
- 位置: src/services/ruleEngine.ts:307
- 现状: `ruleMatchCache` 为 `WeakMap<tabs, Map<sig, matchedIndices>>`，`perTabCache.set(sig, computed)`（307）只写不删、无容量/LRU 上限。`RulesSplitList.tsx:815-822` 的 `draftStats` 依赖 `normalizedDraft`，`RuleInspectorBody.tsx:1447-1452` 每次击键 `applyDraft`，`RulesSplitList.tsx:1533-1538` 名称输入也逐键 `applyDraftPatch`，每次都调用 `previewRulesOnTabs(tabs, [...rules, { ...normalizedDraft, enabled: true }], eligibility)`，生成新条件签名并缓存一份 `matchedIndices`（`getRuleMatchSignature` 不含 name，改名称时仍重跑全部规则签名循环）。编辑期间 `allTabs` 引用稳定，旧签名条目一直保留到快照替换。
- 影响: 长时间编辑草稿或大快照下内存持续增长并加重 GC；每次按键仍需全量扫描 eligibleTabs 并重算所有规则签名。
- 建议: 为 per-tabs 缓存设置 LRU/条目上限（如最近 100 个签名）并按 `rule.id` 淘汰旧签名；草稿预览改为可覆盖的单槽缓存或不写入共享缓存；`draftStats` 使用 `useDeferredValue`/防抖。

### [P2] [PFM(8)] [已修复] 大量组件无选择器整店订阅，任意 store 更新重渲染应用外壳与常驻隐藏组件
- 位置: src/app/page.tsx:22
- 现状: `page.tsx:22-41` 直接解构 `useSnapshotStore()` / `useConfigStore()`，`AppSidebar.tsx:56-79`、`WorkbenchView.tsx:17-32`、`SearchFilter.tsx:31-68`、`TabTreeView.tsx:75-102`、`BatchBar.tsx:18-39`、`ProcessPage.tsx:103-136`、`RulesPage.tsx:381-391`、`useGlobalAiTaggingRunner.ts:15-32`、`AIModelSettingsHopup.tsx:83-100`、`SnapshotFileHopupModal.tsx:80-95`、`SettingsPage.tsx:177-235` 均无 selector；`page.tsx:210-224` 用 `display: activePage === "workbench" ? "flex" : "none"` 让 WorkbenchView 常驻挂载，`isActive` 仅用于跳过键盘监听；`WorkbenchFilterModal.tsx:22-45` 关闭态仍执行 `flattenTabTree`/`unmatchedCount`/`summarizeTabTags` 等 memo。
- 影响: zustand 无 selector 订阅整个 state，任意 `set` 都触发重渲染。流式生成约 6Hz 更新 `generatingAiSessions`、打标每批更新 `aiTabTags`/`aiTaggingTask`，导致根组件 WorkbenchPage、AppSidebar、隐藏的 WorkbenchView/SearchFilter/TabTreeView/BatchBar 全部重渲染（流式仅改 `generatingAiSessions` 时隐藏工作台不会重算过滤树，但组件函数仍重渲染）；用户停在其它页面也在持续空转重渲染。在其它页面修改快照时，隐藏工作台还会重算 `filterTree`/`matchCount`/`flattenVisibleTree`。
- 建议: 所有订阅改为字段级 selector + `useShallow`；`generatingAiSessions` 拆为仅由实时推理叶子组件订阅的 transient 源；非当前页卸载 WorkbenchView 或用 `isActive` 门控重型 memo；关闭态弹窗的 memo 以 `isOpen` 守卫或拆出仅打开时挂载的子组件。

### [P2] [PFM(9)] [已修复] 搜索输入无防抖，每次按键双遍过滤全树并重复执行谓词与对象克隆
- 位置: src/components/editor/SearchFilter.tsx:253
- 现状: `onChange={(e) => setSearchQuery(e.target.value)}` 无防抖/`useDeferredValue`；`WorkbenchView.tsx:69-82` 的 `filterTree` 已遍历整棵树并逐节点执行 `combinedPredicate` 与 searchQuery 匹配（`treeOperations.ts:105-131`），`WorkbenchView.tsx:84-97` 的 `matchCount` 又 `flattenTabTree(filteredTree)` 并再次执行 `combinedPredicate` 与 `toLowerCase` 匹配；`flattenTabTree`（snapshotParser.ts:251-257）对每个节点 `{...tab}` 克隆，`treeOperations.ts:115-124` 也 spread 新对象。启用规则筛选时 `combinedPredicate` 逐标签调用 `matchTabWithRule` 并重复编译正则（与首条规则热路径叠加）。
- 影响: 每次键入触发双遍全树遍历、两倍谓词成本（仅未命中模式下为 explainTabMatch）与一次全量对象分配；数千至万级标签快照上连打输入明显延迟。
- 建议: 搜索值使用 `useDeferredValue` 或 120–150ms 防抖；让 `filterTree` 单次递归同时返回 `{ tree, matchCount }`（区分自身命中与仅结构保留祖先），删除 `matchCount` 的二次 `flattenTabTree`+谓词；`flattenTabTree` 下游不修改标签时直接返回原引用。

### [P2] [PFM(10)] [已修复] parseSnapshot 保留原始 v5 tabs 嵌套数组，内存与体积估算翻倍
- 位置: src/services/snapshotParser.ts:194
- 现状: `finalSnapshot = { ...targetSnapshot, panels, windows: normalizedWindows, extensionBaseUrl }`，Case A 在 95-97 行已标记 `rawTabsFormat` 并把原始嵌套 `tabs` 留在 `targetSnapshot` 上，因此 `finalSnapshot` 同时持有原始 tabs 与标准化 windows；`computeSnapshotHealth`（snapshotDataService.ts:201）用 `JSON.stringify(snapshot, null, 2)` 估体积，`useSnapshotStore` 的 partialize 也会持久化 `rawSnapshot`/`initialSnapshot`。`serializeSnapshot` 只依赖 windows 重建 tabs。
- 影响: 同一批标签在内存与 IndexedDB 中存两份，健康检查展示的 `estimatedJsonBytes` 约虚高一倍，存储与内存占用放大。
- 建议: 构造 `finalSnapshot` 时显式剔除原始 `tabs` 与 `rawTabsFormat`（如 `const { tabs: _rawTabs, ...rest } = targetSnapshot`），仅在导出时由 `serializeSnapshot` 按 windows 重建。

### [P2] [PFM(11)] [已修复] diffEngine 多处用 Array.includes 在 filter 内做成员判断，大快照下退化为 O(n²)
- 位置: src/services/diffEngine.ts:397
- 现状: `currentTree.filter(node => !preserved.includes(node))`（397）、`preserved.includes(node)`（402）、`currentTree.filter(node => !aiOwned.includes(node))`（415）、`if (protectedUnits.includes(node))`（451）均在遍历内对数组做线性扫描；同文件 386-387 对 `protectedIds` 已正确使用 `Set.has`。
- 影响: 当 AI 分类覆盖大部分节点或存在大量有子树/受保护节点时，累计数千万次引用比较，`computeSnapshotDiff` 在处理/Diff 预览主线程明显卡顿；小快照影响较小。
- 建议: 将 `preserved`、`aiOwned`、`protectedUnits` 预先转为 `Set<TabTreeNode>`（或 `Set<string>` id），filter 中使用 `Set.has`，O(n²) 降为 O(n)。

### [P2] [PFM(12)] [已修复] Token 预算估算对中文严重低估，且系统提示与最后一条用户输入不受裁剪
- 位置: src/services/aiService.ts:697
- 现状: `estimateApproxTokens` 为 `Math.ceil(text.length / 2.5)`；`truncateChatTurns`（717-724）只扣除 `sysTokens`，预算下限 `Math.max(2048, ...)`，`while (sliced.length > 1 && totalTokens() > budget) sliced.shift()` 永远保留最后一条消息、不裁剪系统提示。调用方 `aiArchitectEngine.ts:728/858-860` 将完整中文微簇摘要拼入系统提示，`AIPage.tsx:3187` 的 textarea 无 `maxLength`。
- 影响: CJK 文本约 1 字符 ≈ 1 token，按 len/2.5 估算低估 2~2.5 倍；长中文历史或超大系统提示/用户输入时实际请求可能超出 `maxContextTokens` 甚至模型上下文上限，导致 400 或静默截断，预算控制失效。
- 建议: 按字符类别估算（CJK 约 1 token/字，拉丁约 0.25~0.3 token/字符）；为系统提示与最后一条输入预留明确预算，对超长当前输入设硬上限（截断或明确报错）。

### [P2] [PFM(13)] [已修复] SchemeCard 在渲染期反复 flattenTabTree(rootNodes)，滚动时每帧重建全量标签数组
- 位置: src/components/ai/SchemeCard.tsx:972
- 现状: 浮层渲染内 `flattenTabTree(rootNodes).filter((t) => tabIdSet.has(String(t.id)))`（972），"查看全部"弹窗渲染内再次同样调用（1312）；`flattenTabTree` 为每个标签创建新对象。滚动同步 effect（94-167）在 `anchorRect` 变化时 `setActiveClusterInfo` 触发整个 SchemeCard 重渲染。
- 影响: 打开微簇浮层后滚动页面，每帧滚动同步都重渲染并 O(全部标签) 重建过滤，千级标签快照明显掉帧；弹窗每次重渲染同样全量重建。
- 建议: 组件内 `const flatTabs = useMemo(() => flattenTabTree(rootNodes), [rootNodes])` 并建 `Map<string, SideberyTab>` 按 tabIds 查表；滚动定位拆成只更新浮层坐标的轻量子组件。

### [P2] [PFM(14)] [已修复] AIModelSettingsHopup 常驻订阅整个快照 store，打开限制页时同步重复全量聚类
- 位置: src/components/ai/AIModelSettingsHopup.tsx:100
- 现状: `const { rawSnapshot, rootNodes, aiTabTags } = useSnapshotStore();` 无 selector；组件在 AIPage 3302 无条件挂载，关闭时仅 return null，hooks 仍运行。104-110 的 tagSignals 在 isOpen 时即执行 `buildArchitectTagSignals(flattenTabTree(rootNodes), ...)`；112-120 打开 limits 页时同步执行 `clusterSnapshotTabs(allTabs, rawSnapshot.panels, granularity)`，而 AIPage（484-493）已计算过 clusterReport。
- 影响: 弹窗关闭时流式每 160ms 更新与打标每批更新都会让它重渲染；打开"调用参数与限制"页签在主线程同步重复完整聚类，大快照下打开卡顿；且该次聚类未传 `topicTagsByTab` 与 `clusterPolicy`，显示口径可能与 AIPage 实际 report 不一致。
- 建议: 改用细粒度 selector 或仅 `isOpen` 时渲染内部子组件；复用 AIPage 的 `clusterReport` 与 `allTabs` 传入，避免重复聚类并统一口径；`tagSignals` 仅在需要时计算。

### [P2] [PFM(15)] [已修复] 规则列表行未 memo 化且名称输入状态提升到列表组件，输入时整表重渲染
- 位置: src/components/rules/RulesSplitList.tsx:1417
- 现状: `RuleListRow`（395）为普通函数组件，未 `React.memo`；渲染时（1399-1418）传入内联 `onMoveByKeyboard={(direction) => moveRuleToAdjacentVisible(entry.rule.id, direction)}`，960-978 的 drag 回调也未 `useCallback`；名称输入状态 `nameText` 定义在顶层（778），1533-1538 每次按键 `setNameText`（并 `applyDraftPatch`）重渲染整个 RulesSplitList 与全部可见 RuleListRow（1389 直接 map 全量，未虚拟化）。
- 影响: 规则数量上百时在名称输入框每按一键都重渲染整表（含大量内联样式与事件处理器），输入明显卡顿。
- 建议: `React.memo` 包裹 `RuleListRow` 并通过 `useCallback`/ref 按 id 分发稳定回调；将名称输入状态下沉到独立子组件，或仅在 blur/Enter 时更新顶层状态。

### [P2] [PFM(16)] [已修复] AI 规则助手关闭时仍计算全量快照摘要上下文
- 位置: src/components/rules/AIRulesChatModal.tsx:194
- 现状: `snapshotContext` 的 `useMemo` 没有 `isOpen` 判断，而 `if (!isOpen) return null;`（295）位于所有 hook 之后；组件在 `RulesPage.tsx:1120` 无条件渲染，依赖含 `rulesSettings.rules`、`rawSnapshot`、`allTabs`。每次规则增删改或快照变化都会 `flattenTabTree` 并对全部标签执行 `buildUnmatchedSnapshotContext`（逐标签 `explainTabMatch`，O(标签×规则)）。同文件 278 的 stats memo 已有 `isOpen &&` 守卫。
- 影响: 即使 AI 弹窗从未打开，规则管理主流程每次规则变更都会同步执行 O(标签×规则) 的重复求值，抵消 RulesPage 434-437 的 `useDeferredValue` 优化，拖慢规则管理。
- 建议: 在 memo 开头加 `if (!isOpen || !rawSnapshot || allTabs.length === 0) return null;`，或将整个弹窗内容拆为仅在 `isOpen` 时挂载的子组件；同时复用预编译规则/缓存结果（与首条规则热路径优化合并）。

### [P2] [PFM(17)] [已修复] RulesPage 中 RuleGridCard 的 React.memo 被内联 onDragOverIdx 与依赖 draggedRuleIdx 的 onDropIdx 击穿
- 位置: src/components/rules/RulesPage.tsx:1053
- 现状: `RuleGridCard`（94）为 `React.memo`，但 1034-1059 每次渲染新建 `onDragOverIdx={(idx) => { if (draggedRuleIdx !== null) setDragOverRuleIdx(idx); }}`；`handleDropRuleAt`（528-538）依赖 `draggedRuleIdx`，拖拽开始/结束也换引用。
- 影响: 拖拽经过卡片时 `setDragOverRuleIdx` 触发 RulesPage 重渲染，所有可见 RuleGridCard 因新函数 prop 全部重渲染，规则数量多（50+）时拖拽明显掉帧。
- 建议: 用 `useCallback` 稳定 `onDragOverIdx`（内部通过 `draggedRuleIdxRef` 读取当前索引并对相同 idx 去重）；`handleDropRuleAt` 同样改为读取 ref 的稳定 `useCallback`；或把拖拽状态放入 Context 仅卡片按需消费 `isDragTarget`。

### [P2] [PFM(18)] [已修复] Diff 双树对比全量挂载节点且搜索时在每层递归重复过滤
- 位置: src/components/process/DiffHopupModal.tsx:940
- 现状: `expandAllTree` 默认 `true`（73）；顶层 `nodes.filter((n) => nodeMatchesSearch(n, q))`（863），`DiffNodeItem` 内又对 children 调用递归 `nodeMatchesSearch`（940-942，内部遍历整个子树）；每个节点都有 `useEffect(() => { setCollapsed(!expandAll); }, [expandAll])`（907-909）；`estimateHeight` 为内联函数（669），使 `MasonryColumns.tsx:84-87` 的 `useMemo` 每次渲染失效；487/524 同时渲染 before/after 两棵完整树。
- 影响: 数千标签时打开"左右树对比"同时渲染两棵完整树与每节点 state/effect，首屏卡顿；搜索每输入一个字符重新渲染整棵树并在每层重复 O(子树) 过滤，输入明显掉帧。
- 建议: 用 `useDeferredValue` + 预计算一次匹配集合 `Set<id>`，子节点直接按集合判断；默认仅展开前 N 层或使用虚拟滚动；`expandAll` 通过 context 或单个状态传递而非每节点 effect；把 `estimateHeight` 提到组件外稳定引用。

### [P2] [PFM(19)] [已修复] OverviewHopup 打开时同步执行聚类、规则预演与基线 diff，易阻塞主线程
- 位置: src/components/layout/OverviewHopup.tsx:149
- 现状: 打开弹窗的 analytics `useMemo`（59-231）内同步执行 `clusterSnapshotTabs(allTabs, panels, "balanced")`（149）、`previewRulesOnTabs(allTabs, rules, {...})`（151）和 `compareSnapshotsBaseline(initialSnapshot, rawSnapshot, activeWindowId)`（200）；依赖含 `rawSnapshot`/`initialSnapshot`/`rootNodes`/`rules`/`aiTabTags` 等，弹窗打开期间这些引用变化会整套重算。
- 影响: 大快照下点击侧栏"快照分析"出现可感知主线程卡顿；`compareSnapshotsBaseline` 对每个面板 filter 全量 tabs（O(panels×tabs)），聚类无缓存，打开期间任何 store 相关变更都重复整套计算。
- 建议: 按 snapshot 引用缓存 clusterReport/ruleStats 或复用已有结果；重计算移入 `startTransition`/Web Worker；拆分依赖，避免无关字段变化触发整块重算。

### [P2] [PFM(20)] [已修复] computeSnapshotHealth 与导出预览对整份快照做美化序列化并创建 Blob，切换选项重复执行
- 位置: src/services/snapshotDataService.ts:201
- 现状: `computeSnapshotHealth` 执行 `new Blob([JSON.stringify(snapshot, null, 2)]).size`；`SnapshotFileHopupModal.tsx:131-140` 打开弹窗即调用；`155-183` 的 `exportPreview` memo 仅判断 `isOpen && rawSnapshot`（未判断 viewMode），调用 `buildFilteredExportSnapshot` + `serializeSnapshot`（非 compact 时 `JSON.stringify(copy, null, 2)`）+ `new Blob([jsonString]).size`，依赖包含每个导出选项（scopeMode/selectedPanelIds/dedupOnExport/compactJson/resetSnapshotIdOnExport/resetSnapshotTimeOnExport），每次切换选项重新执行；导入新快照时 rawSnapshot/rootNodes 变化还会再序列化一次。
- 影响: 大快照下打开弹窗或切换任意导出选项都会在主线程对完整快照做缩进序列化并复制大字符串/Blob（约 1.5–2 倍紧凑 JSON 体积），造成可感知卡顿；仅查看健康信息或切到 compare 页也承担该开销。
- 建议: 体积估算改用紧凑 `JSON.stringify` 的 `length` 或已有 `rawFileSize`（SnapshotFileHopupModal.tsx:85/892），无需缩进与 Blob；导出预览仅在 io 视图/展开导出区/点击下载时计算或延迟（`useDeferredValue`/`requestIdleCallback`），大小与完整导出内容解耦，依赖按真正影响输出的选项拆分。

### [P2] [PFM(21)] [已修复] 首屏入口 page.tsx 为 "use client" 且静态导入全部页面与弹窗，未做代码分割
- 位置: src/app/page.tsx:8
- 现状: `src/app/page.tsx:1` 为 `"use client"`，4-13 行静态导入 `AppSidebar`/`WorkbenchView`/`ProcessPage`/`RulesPage`/`AIPage`/`SettingsPage`/`AIDiffModal`/`AIMergeReportModal`/`OverviewHopup`；AIPage 约 3388 行、SettingsPage 约 3389 行、ProcessPage 1852 行、RulesPage 1157 行，且 AIPage 静态拉入 `tabClusterEngine`、`schemeClusterSplit`、`aiService` 等重依赖；三个弹窗在 251-257 无条件挂载；全仓无 `next/dynamic` 或 `React.lazy`。
- 影响: 只停留在工作台首屏也要下载、解析并执行 Process/Rules/AI/Settings 四个大页面及其依赖（聚类、AI 引擎、Markdown 解析、规则引擎等），显著增加首屏 JS 体积、解析时间与 TTI，低端设备可交互延迟更长。
- 建议: 对非默认页（AIPage、SettingsPage、RulesPage、ProcessPage）和重型弹窗（AIDiffModal、AIMergeReportModal、OverviewHopup）使用 `next/dynamic(() => import(...), { ssr: false, loading })`，仅在 `activePage` 匹配或弹窗打开时渲染；保留 WorkbenchView 静态导入与 `workbenchMounted` 保活逻辑。

### [P2] [PFM(22)] [已修复] AI 诊断与方案修复请求未接入 AbortSignal，点"停止生成"不会真正取消网络请求
- 位置: src/components/ai/AIPage.tsx:781
- 现状: `diagController` 只注册到 `beginAiGeneration` 用于 UI 状态，`sendArchitectDiagnosisRequest` 的 options 未传 `signal`（底层 `sendAIConversationRequest` 支持）；`repairSchemesIfNeeded`（1219-1231）调用也未传 `controller.signal`（`schemeRepairService.ts:141、163-168` 已透传 `AICallOptions`）。
- 影响: 用户停止诊断或校验阶段停止后，fetch 继续到完成并继续计费 token，仅结果在 797/1303 行被丢弃；不可达端点或长输出时资源长期占用。
- 建议: 在 `sendArchitectDiagnosisRequest` 与 `repairSchemesIfNeeded` 调用处补 `signal: controller.signal`；确保错误处理识别 `AbortError` 且不把中止当作普通失败重试或提示。
- 关闭说明: 与 [COR(7)] 为同一问题（重复条目），已随第一波工单 05（AI 架构师页 P1）关闭。

### [P3] [PFM(23)] stableClusterKey 在排序比较器中被反复重算并 sort/join
- 位置: src/services/tabClusterEngine.ts:615
- 现状: `stableClusterKey`（222-226）每次调用执行 `[...cluster.tabIds].map(String).sort().join("|")`，在 smallCandidates 排序（520-522）、rawClusters 排序（612-616）、最终排序（668-672）的比较器中每次比较调用两次，并使用依赖 locale 的 `localeCompare`。
- 影响: 对上千候选/微簇产生 O(n log n) 次数组复制、排序与较慢的 localeCompare；单次 tabIds 通常很小，开销有限。
- 建议: 排序前为每个单元/微簇预计算一次 key（`Map<object,string>` 或包装成 `[key, item]`），比较器只读字符串并用 `a < b ? -1 : a > b ? 1 : 0`。

### [P3] [PFM(24)] AI 规则助手 200ms 定时器更新顶层 liveTrace，导致消息区与草案区高频重渲染
- 位置: src/components/rules/AIRulesChatModal.tsx:456
- 现状: `setInterval` 每 200ms 对顶层 `liveTrace` state 做 `setState`（456-470），触发整个模态重渲染：`visibleDrafts` 过滤、`drafts.map` 与 `formatRuleConditionsCompact` 重复计算；`ThinkingTraceView` 已有自己的 500ms 计时器且 effect 依赖 `trace.durationMs`，父组件更新反而不断重启子组件计时 effect。
- 影响: 流式生成期间顶层每 200ms 重渲染并重复计时逻辑；历史 `MarkdownView`/`ThinkingTraceView` 已 memo，故主要浪费在顶层与草案区，CPU 占用增加。
- 建议: 把 liveTrace 计时与渲染拆到独立子组件订阅，或去掉父级 200ms 定时器、仅依赖 `ThinkingTraceView` 内部计时并降低步进更新频率（500ms–1s）。

### [P3] [PFM(25)] [已修复] Dialog.Content 每次渲染都同步读取 offsetHeight 并驱动高度动画
- 位置: src/components/ui/dialog.tsx:158
- 现状: `useLayoutEffect`（158-192）无依赖数组，每次重渲染执行 `el.offsetHeight`（167）强制同步布局并可能重启 `height 230ms` 过渡；161 行只检查 `prefers-reduced-motion`，未读取 page.tsx:80 设置的 `data-motion-mode`。`RuleEditorModal.tsx:189-203`、`RulesSettingsHopup.tsx:67-80`、`WorkbenchFilterModal.tsx:127-139` 等自动高度弹窗输入时会真实触发。
- 影响: 自动高度弹窗内每按一键触发一次强制同步布局，放大输入延迟；"动效：精简"模式下 JS 仍按完整 230ms 逻辑运行。
- 建议: 改用 `ResizeObserver` 监听内容高度或依赖具体内容/children 的 effect；同时检查 `document.documentElement.dataset.motionMode`，在 reduced/off 时跳过动画与布局读取。
- 关闭说明: 已改为 `ResizeObserver`（`useEffect([style?.height])`）并在 `data-motion-mode="reduced"|"off"` 或 `prefers-reduced-motion: reduce` 时直接跳过动画，避免每次渲染触发同步布局回流。

### [P3] [PFM(26)] extractDomainByMode 的 custom 模式每次调用重新编译 RegExp，被聚类标签调用两次
- 位置: src/services/domainMergeEngine.ts:100
- 现状: custom 分支每次调用执行 `new RegExp(customPattern.trim(), "i")`，无按 pattern 缓存；`applyDomainMergeToTreeNodes` 第 158 行分桶与第 202 行渲染对每个被聚类的标签各调用一次，`diffEngine.ts:346` 跨面板合并还会对每个 unit 再编译一次。
- 影响: 几千标签时上万次 RegExp 构造；若用户写了复杂正则，会放大地图执行开销。
- 建议: 在 `applyDomainMergeToTreeNodes` 入口按 customPattern 预编译一次正则并传给内部提取函数（或按 pattern 做 Map 缓存）；缓存 `node.id -> domainKey` 避免第 202 行重复计算。

### [P3] [PFM(27)] 测试 AI 连接沿用 120~300 秒重超时且不可取消
- 位置: src/services/aiService.ts:1250
- 现状: `testAIConnection` 调用 `sendAIChatRequest(config, ...)` 未传 options/signal；`sendAIChatRequest` 转调 `sendAIConversationRequest`，默认 `taskKind ?? "heavy"`（748），`resolveCallSettings`（621）默认 `timeoutSeconds=120` 并夹在 10~300 秒；`AIModelSettingsHopup.tsx:260-271` 与 `SettingsPage.tsx:392-403` 都只 await 并设置 `isTesting`，无 AbortController。
- 影响: 填写不可达端点点击"测试连接"可能卡住 2~5 分钟（代理上限约 180 秒，直连最长 300 秒），关闭弹窗或切换供应商也无法取消。
- 建议: `testAIConnection` 接受外部 signal，显式传 `taskKind: "light"` 与独立短超时（如 15 秒），并透传界面取消信号。

### [P3] [PFM(28)] 多处随规模增长的算法热点：truncateChatTurns 循环重算 token、scoreScheme 数组 includes 判重、launchpadScope 重复计算聚类范围
- 位置: src/services/aiService.ts:720
- 现状: `truncateChatTurns`（720-724）每 `shift()` 一次就重新 `sliced.reduce(...estimateApproxTokens...)`；`schemeQuality.ts:217-219` 的 `coverage.coveredClusterIds.includes(c.id)` 在 `coveredClusterIds` 为 `string[]` 时 O(C²)，且 `AIPage.tsx:198-200` 的 SchemeTabsGroup 每次渲染对每个方案调用 `scoreScheme`，`pickRecommendedSchemeIndex` 再次逐方案调用；`AIPage.tsx:591-594` 的 `scopedClusterReport` 与 `613-625` 的 `launchpadScope` 在无 override 时对同一 report 重复调用 `scopeClusterReport` 及 `computeSnapshotComposition`/`getDuplicateUrlSet`。
- 影响: 长上下文裁剪 O(n²)（受 `maxHistoryTurns<=30` 限制，实际较小）；`scoreScheme` 的 O(C²) 被流式渲染放大；`launchpadScope` 在排除面板/标签变化时重复范围裁剪与组成统计。
- 建议: `truncateChatTurns` 预先缓存每轮 token 并维护累计值 O(1) 扣减；`scoreScheme` 将 `coveredClusterIds` 转 Set 后 `has`；合并 `scopedClusterReport` 与 `launchpadScope` 的范围裁剪/组成统计到一个共享 `useMemo`，避免重复调用 `scopeClusterReport`（并配合 SchemeTabsGroup 的 memo 化）。


## 使用逻辑与交互流程

### [P1] [UX(1)] [已修复] 中文输入法组合输入时按 Enter 会误发送消息
- 位置: src/components/ai/AIPage.tsx:3194
- 现状: 发送框 `onKeyDown` 仅判断 `e.key === "Enter" && !e.shiftKey` 就 `preventDefault()` 并调用 `handleSendMessage()`，没有 `e.nativeEvent.isComposing` 或 `e.keyCode === 229` 守卫。同样的遗漏出现在会话重命名输入（src/components/ai/AIPage.tsx:1804）和自定义模型置顶输入（src/components/ai/AIModelSettingsHopup.tsx:529）。同仓库 src/components/ai/AIRulesChatModal.tsx:1748 已正确写成 `!e.nativeEvent.isComposing`。
- 影响: 中文拼音输入法下按 Enter 确认候选词会被当作发送/提交，未上屏的拼音或半成品被发出并清空输入框；重命名与置顶输入也会在选词时被提前提交。
- 建议: 在 Enter 分支前加入 `if (e.nativeEvent.isComposing || e.keyCode === 229) return;`，并把该判断抽成通用提交处理函数（或 hook），复用到发送框、重命名输入、置顶输入三处。

### [P2] [UX(2)] [已修复] 单条规则测试器不提供面板/容器输入，作用域与容器条件无法正确测试
- 位置: src/components/rules/RuleInspectorBody.tsx:1283
- 现状: 测试器调用为 `testTabAgainstRules({ url: testUrl, title: testTitle }, rules)`，UI（src/components/rules/RuleInspectorBody.tsx:2166-2186）只有 URL 与标题两个输入；src/components/rules/RulesPage.tsx:779 的网格测试器同样只传 url/title。而 `testTabAgainstRules`（src/services/ruleEngine.ts:786-805）本身支持 `panelId`/`containerId`，并会把缺省 panelId 固定为 `"main"`、containerId 留为 `undefined`。
- 影响: 任何 `scope=panel/container` 的规则，或包含 panel/container 条件的规则，在测试器中即使 URL/标题本应匹配也常常显示“未命中任何已启用规则”；容器条件在空 needleg 下恒为 false（否定操作符甚至恒为 true），用户会据此误改本身正确的规则。panel 规则仅在目标面板恰为 `"main"` 时偶然命中。
- 建议: 在测试器 UI 增加面板与容器选择（默认取当前快照的面板/容器），将选中值传入 `testTabAgainstRules`；未选择容器时明确提示“未指定容器”，不要用 `undefined` 静默参与匹配。

### [P2] [UX(3)] [已修复] 兜底方案文案与 AI 证据边界相悖，暗示“断舍离/待关闭”
- 位置: src/services/aiArchitectEngine.ts:1393
- 现状: `getFallbackSchemes` 生成的用户可见离线方案仍使用促清理文案：第 1312 行 `` description: `聚合剩余 ${remainingClusters.length} 个小微簇，便于集中断舍离` ``，第 1392-1393 行 `"📥 [折叠] 零散长尾待清区"` 与 `"集中待筛选或待关闭的孤立页，随时一键释放内存"`。而 src/services/aiPrompts.ts:22 的 `AI_EVIDENCE_POLICY` 禁止推断资源价值/清理意愿，第 101 行更写明 `tail_misc 表示主题证据不足，不代表低频、过期或应该关闭`。
- 影响: 离线兜底是常用路径，这些文案向用户传达了与产品原则相反的低价值判断，可能诱导误关标签页，并与 AI 生成方案的口径不一致。
- 建议: 改为中性描述，例如“未分配/主题待确认的散页，集中查看后再决定去向”，与 `ARCHITECT_EVIDENCE_POLICY` 的措辞保持一致，并同步修改方案名称。

### [P2] [UX(4)] [已修复] 编辑方案/大纲会触发聊天流强制滚到底部
- 位置: src/components/ai/AIPage.tsx:418
- 现状: `useEffect` 依赖 `[aiChatMessages, isGenerating]`，只要数组引用变化就执行 `messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })`；而 `updateSchemeInChat`（src/store/useSnapshotStore.ts:1322-1341）与 `updateOutlineInChat`（1342-1356）无论消息内容是否变化都通过 `.map` 返回新数组。触发入口包括大纲保存（AIPage.tsx:2374）、方案卡微调/移动微簇（2586）、拆簇与批量拆簇（1375、1423、1457、1508）、Blueprint 保存/应用（3376、3381）。
- 影响: 用户在长消息内点击微簇芯片移动/排除微簇或保存大纲时，视图被平滑滚到底部，打断当前操作位置，长会话中需要反复找回原处。
- 建议: 依赖改为消息数量与最后一条消息 id，例如 `[aiChatMessages.length, lastMessageId, isGenerating]`，仅在新增消息或生成开始/结束时滚动；方案/大纲的原地更新不触发滚动。

### [P2] [UX(5)] [已修复] 合并报告静默截断明细（80/120 条）且无加载更多提示
- 位置: src/components/ai/AIMergeReportModal.tsx:765
- 现状: 分组视图每分类 `items.slice(0, 80)`（第 765 行），平铺视图 `filteredItems.slice(0, 120)`（第 788 行），两处均无“显示更多”或截断提示；第 736 行分类 Badge 与第 554-582 行统计卡显示完整 `items.length`。搜索虽然基于完整 `filteredItems`/`itemsByCat` 过滤，可命中被截断条目，但界面没有任何“只展示部分”的提示；`buildMarkdownReport`（326-329）自身也截断为前 100 条。
- 影响: 快照超过阈值时大量标签在界面不可见，分类 Badge 与统计仍显示总数，用户会误以为报告完整，无法核对被截断标签的去向或改判，导出的 Markdown 也会缺项。
- 建议: 改为分页或虚拟列表，并在列表底部显示“已展示 X / 共 Y 条”；若保留导出入口，需同时修正 Markdown 导出的 100 条截断，或明确标注导出范围。

### [P2] [UX(6)] [已修复] 切换页面会卸载 AIPage，未发送草稿、面板锁定与大纲编辑状态丢失
- 位置: src/app/page.tsx:243
- 现状: 页面按 `{activePage === "ai" && <AIPage />}` 条件渲染，切到 process/rules/settings 即卸载 AIPage（WorkbenchView 则通过 `isActive` 保持挂载）。AIPage 内 `inputPrompt`（第 356 行）、`excludedPanelIds`（389）、`selectedDirectionId`（390）、`editingOutlineDraft`（401-402）、`selectedGrillOptions`（400）都是组件本地 `useState`，未写入 store。ProcessPage 的 `clusterMode`（142）、`pipeline`（175-181）、`diffResults`（186-196）等同样在卸载时重置。
- 影响: 用户写好提示词或锁定面板后去规则页确认再回来，输入草稿、会话作用范围和大纲编辑内容全部重置；处理页的聚类模式与流水线状态也每次进入重来，形成明显的重复劳动。
- 建议: 将会话级草稿状态（`inputPrompt`、`excludedPanelIds` 等）提升到 store 并按 `activeChatSessionId` 存放，或像 Workbench 一样在 page.tsx 中保持 AI 页挂载并用 `display:none` 切换。

### [P3] [UX(7)] 复制 URL 在剪贴板不可用或写入失败时仍提示成功
- 位置: src/components/rules/RuleHitHopup.tsx:436
- 现状: 第 428-436 行 `navigator.clipboard?.writeText(tab.url)` 未 await，返回的 Promise 仅挂 `.catch(() => {})` 吞掉拒绝；catch 块注释写明“忽略剪贴板不可用错误，保持与旧弹层一致的成功提示”，随后无条件 `toast.success("已复制 URL")`。
- 影响: 在非安全上下文、剪贴板权限被拒或 API 缺失时实际没有复制任何内容，界面仍提示成功，用户会粘贴出旧剪贴板内容。
- 建议: 改为 `async` 处理并 `await navigator.clipboard.writeText(tab.url)`，仅在 resolve 后提示成功；失败或 API 缺失时提示“复制失败，请手动复制”，如需降级可尝试 `document.execCommand("copy")` 并检查返回值。

### [P3] [UX(8)] 实时思考链路强制自动滚动，用户无法回看前文
- 位置: src/components/ai/ThinkingTraceView.tsx:58
- 现状: 第 58-62 行的 effect 在 `isLive && trace.reasoning` 变化时无条件执行 `scrollTop = scrollHeight`，不判断用户是否在底部；推理容器（222-251）为 `maxHeight: 240px; overflowY: auto`。计时器 effect（44-56）在 `isLive` 为真时即启动 500ms interval，且不依赖 `expanded`，折叠状态下也会持续 `setLiveElapsedMs` 触发整块重渲染。
- 影响: 模型实时输出时用户向上滚动阅读已输出推理会被立刻拽回底部；折叠或非激活面板时仍每 500ms 重渲染一次，造成不必要的开销。
- 建议: 仅在用户本已接近底部（如 `scrollHeight - scrollTop - clientHeight < 40`）时自动滚动，或提供“跟随最新”开关；计时器只在 `isLive && expanded` 时运行。

### [P3] [UX(9)] 删除/撤销后选中回退忽略当前筛选，可能选中列表中被隐藏的规则
- 位置: src/components/rules/RulesSplitList.tsx:852
- 现状: 第 852-856 行在 `selectedId` 失效时从全量 `normalizedRules` 按 `lastKnownIndexRef` 取邻项，只有 `selectedId` 为空时才在第 865 行使用 `visibleRules[0]`。删除菜单（1697-1699）只调用 `onDelete` 不重置 `selectedId`，随后第 884-889 行会把 `selectedId` 同步成该回退规则的 id。
- 影响: 搜索或状态筛选生效时删除/撤销选中规则，右侧检查器会展示一条左侧列表根本不可见的规则，用户会以为选择丢失或错位，并可能在不可见状态下误操作该规则。
- 建议: 回退时优先在 `visibleRules` 中按原索引寻找最近可见规则，找不到再回退到可见首项或空状态；回退后确保选中 id 与可见列表一致。

### [P3] [UX(10)] 检查器搜索提示可搜标题，但实际只匹配前几个样例标题
- 位置: src/components/process/MicroClusterInspectorModal.tsx:97
- 现状: 第 92-98 行搜索只匹配 `clu.id`、名称、`clu.domains` 与 `clu.sampleTitles`；而 `sampleTitles` 在 src/services/tabClusterEngine.ts:276 被限制为最多 4 条，汇总簇在第 645 行再次 `slice(0, 4)`。第 255 行 placeholder 却写“搜索簇 ID、名称、域名或标题…”。
- 影响: 用户搜索簇内第 5 条之后的任意标签标题会搜不到，误判该标签不在任何簇中，从而重复处理或错误排除簇。
- 建议: 通过 `tabById` 遍历 `clu.tabIds` 的 `title`/`url` 进行匹配（可预先构建小写索引），或把 placeholder 收窄为“搜索簇 ID、名称、域名或样例标题”。

### [P3] [UX(11)] [已修复] Shift 点击未实现区间选择，且工作台只有撤销入口没有重做入口
- 位置: src/components/editor/TabTreeView.tsx:407
- 现状: 第 407 行 `selectTab(node.id, e.ctrlKey || e.metaKey || e.shiftKey)` 把 Shift 当作与 Ctrl 相同的单行切换，store 的 `selectTab` 虽声明 `isRange` 参数（src/store/useSnapshotStore.ts:256），实现（606-627）完全未使用 `isRange`，也没有锚点记录。store 已实现 `redo`/`redoStack`（1079-1098），但组件层无任何 `redo` 引用；src/components/editor/SearchFilter.tsx:94-105 只处理 `Ctrl/Cmd+Z` 撤销（要求 `!e.shiftKey`），553-566 仅提供撤销按钮。
- 影响: 用户无法像常规列表那样 Shift 连续选择一段标签；撤销后没有重做按钮或 `Ctrl+Shift+Z`/`Ctrl+Y` 快捷键，误撤销只能靠再次执行操作弥补。
- 建议: 记录上次点击锚点，在 Shift 点击时按可见 `flatItems` 计算区间选择并实现 `isRange` 分支；在 SearchFilter 中增加重做按钮与 `Ctrl+Shift+Z`/`Ctrl+Y` 快捷键处理。
- 关闭说明: `TabTreeView` 记录上次点击锚点并在 Shift 点击/按键时按 `flatItems` 选中连续区间；`SearchFilter` 新增「重做」按钮与 `Ctrl/Cmd+Shift+Z`、`Ctrl/Cmd+Y` 快捷键。

## UI 布局与视觉

### [P1] [UI(1)] [已修复] 确认弹窗在默认「抽屉」风格下被强制渲染为全高侧边抽屉
- 位置: src/components/ui/FeedbackHost.tsx:104
- 现状: 统一确认弹窗的 `<Dialog.Positioner style={{ zIndex: 260 }}>` 没有设置 `data-dialog-layout="classic"`；而 `DEFAULT_UI_SETTINGS.dialogStyleMode` 默认为 `"drawer"`，`page.tsx` 会在非 classic 模式下给 `documentElement` 设置 `data-dialog-style="drawer"`，globals.css:2496-2517 再以 `!important` 把所有非 classic 的 `.sr-dialog-positioner` 改为右对齐、拉伸，并把 `.sr-dialog-content` 强制成 `height: 100vh`、`width: min(560px, 92vw)`、`border-radius: 16px 0 0 16px`。FeedbackHost.tsx:105-115 的 Content 样式（`maxWidth: 400px`、`92vw`、`0.95rem` 圆角、居中三段布局）明显是按居中确认框设计的。AddProviderModal、ConfigImportModal、ConfigExportModal、CredentialBackupModal、OverviewHopup、SnapshotFileHopupModal 等都已显式 opt-out，确认弹窗遗漏；RuleImportModal.tsx:40、RuleEditorModal.tsx:188、WorkbenchFilterModal.tsx:125 同样未 opt-out。
- 影响: 默认设置下所有 `confirmAction`（删除供应商、清空缓存、覆盖导入、还原原件等）都变成右侧 100vh 抽屉，内容挤在顶部、按钮不居中，确认场景的视觉层级被破坏。
- 建议: 给确认弹窗的 `Dialog.Positioner` 加 `data-dialog-layout="classic"`；同时逐个检查上述小型弹窗，需要居中确认语义的显式 opt-out，避免被全局抽屉样式劫持。

### [P2] [UI(2)] [已修复] 排序确认弹层一次性渲染所有归属变化，大快照下产生数千 DOM 行
- 位置: src/components/rules/RuleBatchReviewModal.tsx:43
- 现状: `{review.plan.changes.map((change, i) => <li key={`${change.tabId}_${i}`}>...`（42-47 行）对全部 change 直接 map；`planRulesSort` 在 ruleOperations.ts:41-48 为每个归属变化的可整理标签 push 一条 change，`useRuleBatchActions.ts` 也无数量上限。上方文案只显示 `review.plan.changes.length` 总数，列表本身无截断、聚合或虚拟化。
- 影响: 在数千标签的快照上点击"按命中数排序"，确认弹层会立即渲染数千个列表项，打开明显卡顿，且用户无法从超长列表中确认影响范围。
- 建议: 只渲染前 N 条（如 50/100）并在末尾提示"另有 X 个标签归属将变化"；或按 `fromRuleName → toRuleName` 聚合计数展示，细节按需展开；必要时使用虚拟列表。

### [P2] [UI(3)] [已修复] 窄屏下 Diff 左右树对比仍强制双列，内容被压缩
- 位置: src/components/ai/AIDiffModal.tsx:553、src/components/process/DiffHopupModal.tsx:458
- 现状: 两处树视图容器都写死 `gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)"`，为内联样式、无媒体查询覆盖；`isNarrowScreen` 仅用于面板下拉/选择器（AIDiffModal.tsx:69/87-92/422，DiffHopupModal.tsx:267），树对比区未使用。AIDiffModal 的 Dialog 宽度为 94vw，标题在 AIDiffModal.tsx:1271-1278 使用单行 ellipsis 截断。
- 影响: 窗口宽度 <800px（手机、窄侧栏）时两列各约 45-47vw，缩进后的标题、域名与计数被严重截断，几乎无法阅读和操作，同时浪费纵向空间。
- 建议: 在 `isNarrowScreen` 时改为单列，并复用 SegmentGroup/UnifiedSelect 切换"处理前/处理后"（或上下堆叠、各自独立滚动），搜索过滤保持两侧同步。

### [P2] [UI(4)] [已修复] 关闭 AI 打标时，Bento 底部行在宽屏留下空列
- 位置: src/components/process/ProcessBentoView.tsx:539
- 现状: 底部行 `<div className="sr-grid-balanced" style={{ gap: "0.75rem" }}>` 内是 `aiCards`（`p.aiTaggingEnabled ? [...] : []`）加 1 张"组合流水线"卡片；默认 `DEFAULT_AI_TAGGING_CONFIG.enabled === false`，因此只有 2 项。globals.css:2172-2179 在容器 `min-width: 800px` 下设为 `repeat(3, minmax(0, 1fr))`，且只为 `:nth-child(3n + 1):last-child` 做跨列，2 个子项时末项不匹配，第三列留空。代码注释还写着 "symmetric, zero orphans"。
- 影响: 桌面默认状态下底部行只有两张卡片占前两列，右侧出现空白，破坏网格对称性，卡片宽度也与上一行三列不一致。
- 建议: 底部网格按实际卡片数自适应（如 `repeat(auto-fit, minmax(240px, 1fr))`），或在仅 2 项时使用两列布局/让"组合流水线"占满剩余空间。

### [P2] [UI(5)] [已修复] BatchBar 固定居中胶囊无最大宽度与换行，窄屏下按钮被裁切且缺少 toolbar 语义
- 位置: src/components/editor/BatchBar.tsx:93
- 现状: 浮条为 `position: "fixed"`、`bottom: "1.25rem"`、`left: "50%"`、`translateX(-50%)`、`borderRadius: "9999px"`、`display: "flex"`，无 `maxWidth`、`flexWrap`、`overflowX`，也没有 `role="toolbar"`/`aria-label`。选中后同时渲染删除/固定/取消固定/移至/建为分组/AI 打标/存为规则/取消等 8 个控件（117-257 行），总宽约 570-660px。末尾取消按钮（247-257 行）只有 `<X size={13} />`，无 `aria-label`，`Button.tsx` 的兜底 aria-label 仅取 `title` 或字符串 children，此处均为空。
- 影响: 375-600px 窄屏下胶囊宽度超出视口，两端按钮不可见也不可点，且无法滚动；`left: 50%` 相对整个 viewport 定位，左侧 AppSidebar（210px/64px）与 WorkbenchView 面板栏（184px）会让胶囊明显偏离树区域中心。读屏软件不会将其识别为工具栏，取消选择按钮没有可访问名称。
- 建议: 容器加 `role="toolbar" aria-label="批量操作"`、`maxWidth: "calc(100vw - 1.5rem)"`、`flexWrap: "wrap"` 并配合 `justifyContent: "center"`（窄屏可改为底部操作条或"更多"菜单收纳次要动作）；取消按钮补 `aria-label="取消选择"`；居中改为按主内容区计算而非整个视口。

### [P2] [UI(6)] [已修复] 模型搜索下拉被 CollapsibleSection 的 overflow:hidden 裁剪
- 位置: src/components/ui/collapsible.tsx:113
- 现状: 折叠内容内层 `<div style={{ overflow: "hidden", minHeight: 0 }}>` 会裁剪绝对定位后代；SettingsPage.tsx 把模型输入区包在 CollapsibleSection 内，1773 行的 `position: "relative"` wrapper 与 1848-1866 行 `position: "absolute"`、`maxHeight: "220px"` 的下拉都位于该裁剪区内。下拉下方可用高度（置顶模型条 + API Key 行 + 操作行 + padding）约 130-160px，不足 220px。
- 影响: 展开模型下拉后，超出折叠区块底边的部分被裁掉，滚动条下段也不可见，用户无法完整浏览/点选模型，视觉上明显截断。
- 建议: 下拉改用带 Portal 的 Ark Popover/Select 浮层（挂到 body）；或折叠展开动画结束后将内容容器改为 `overflow: visible`，并为下拉预留空间。

### [P3] [UI(7)] 规则编辑器条件行使用固定像素列宽，窄视口下值输入框被严重挤压
- 位置: src/components/rules/RuleEditorModal.tsx:393
- 现状: 条件行为 `gridTemplateColumns: "102px 94px 1fr 28px"`，弹窗宽度为 94vw / maxWidth 620px；约 400px 视口扣除 padding 与间距后，值输入列只剩约 60-70px。同项目的 RuleInspectorBody.tsx:1185-1193 已用 `matchMedia('(max-width: 560px)')` 做上下堆叠，编辑器未做响应式处理。
- 影响: 小屏/分屏下条件值几乎无法输入和核对，编辑体验明显劣化。
- 建议: 复用 RuleInspectorBody 的窄屏断点，在窄视口把条件行切成两行（字段/操作符一行，值+删除一行），或改用 `flex-wrap` 加最小宽度约束。

### [P3] [UI(8)] [已修复] 筛选弹窗没有 maxHeight 与内部滚动，小高度窗口下内容被裁切
- 位置: src/components/editor/WorkbenchFilterModal.tsx:137
- 现状: `Dialog.Content` 内联 `display: "flex"`、`flexDirection: "column"`、`overflow: "visible"`，未设置 `maxHeight`；body（185 行）也没有 `overflowY: "auto"`；`dialog.tsx` 的 Positioner 为固定居中且无滚动规则。内容包含 3 个 UnifiedSelect、3 个 SwitchRow 加头尾，高度约 450-500px。同目录 WorkbenchSettingsModal.tsx:71/78/111 已采用 `maxHeight: "85vh"` + body `overflowY: "auto"`。
- 影响: 移动横屏、小分屏等低高度窗口下，底部开关和"完成"按钮超出视口且无法滚动，用户无法完成筛选设置。
- 建议: 对齐 WorkbenchSettingsModal：Content 设置 `maxHeight: "85vh"` 与 `overflow: "hidden"`，body 设置 `overflowY: "auto"`，头部和底部固定。
- 关闭说明: `WorkbenchFilterModal` 已对齐 `WorkbenchSettingsModal`，`Dialog.Content` 设 `maxHeight: "85vh"` 与 `overflow: "hidden"`，body 设 `overflowY: "auto"`。

### [P3] [UI(9)] [已修复] 行尾元数据全部 flexShrink:0，窄宽度下标题被挤压至不可读；竖向面板名无悬停提示
- 位置: src/components/editor/TabTreeView.tsx:540
- 现状: 行尾元数据容器为 `flexShrink: 0`，内部包含重复徽标、置顶、最多 2-3 个 AI 标签胶囊、容器徽标、域名徽标和行尾按钮；标题 span（514-538 行）只有 `flex: 1` + `overflow: hidden`，可被压缩到接近 0 宽度，行本身无横向裁切。WorkbenchView.tsx:297-339 的 `PanelRailItem` 对长面板名使用 ellipsis 但未设置 `title`（横向条 198 行有 `title={p.name}`）。
- 影响: 窄面板或长标签场景下标题被挤没、右侧内容溢出；竖向面板栏悬停也无法看到完整名称。
- 建议: 限制行内标签展示数量并提供 `+N` 折叠，按容器宽度隐藏低优先级徽标（容器/域名），给标题设置 `minWidth`；为 `PanelRailItem` 按钮补 `title={label}`。
- 关闭说明: 标题 span 增加 `minWidth: "90px"`；行内 AI 标签最多显示 2 个，其余折叠为带 `title` 提示的 `+N` 胶囊；`PanelRailItem` 补充 `title={label}`。

### [P3] [UI(10)] 规则页 URL 测试区固定两列最小宽度，窄屏/窄容器横向溢出
- 位置: src/components/rules/RulesPage.tsx:979
- 现状: `<div style={{ display: "grid", gridTemplateColumns: "minmax(220px, 2fr) minmax(160px, 1fr)", gap: "0.5rem" }}>`，最小列宽合计 388px，无媒体查询或 `auto-fit` 回退。外层 main 与页面容器为 `overflow: hidden`，375px 视口下可用内容宽度远小于 388px。RuleInspectorBody.tsx:292-296 的 `TESTER_GRID_STYLE` 已采用 `repeat(auto-fit, minmax(190px, 1fr))`。
- 影响: 窄屏或分栏窄容器中，URL 输入框与标题输入框被横向裁切，内容不可完整查看。
- 建议: 改为 `repeat(auto-fit, minmax(180px, 1fr))`，或增加 `@media (max-width: 560px)` 单列回退，参考 `TESTER_GRID_STYLE`。

### [P3] [UI(11)] Menu/Popover 的 Portal 挂载到带 overflow:hidden 与持久 transform 的 Dialog.Content，弹窗内浮层可能被裁剪（待确认）
- 位置: src/components/ui/menu.tsx:21
- 现状: menu.tsx:21 与 popover.tsx:22 使用 `<Portal container={dialogContainer}>`，容器在 dialog.tsx:152 被设为 `Dialog.Content` 节点；dialog.tsx:209 给 Content 设置 `overflow: "hidden"`，globals.css:1986-1988 的 `animation: sr-modal-in ... forwards` 结束帧为 `transform: translateY(0) scale(1)`（非 none），持续形成 containing block 与层叠上下文。当前仅 AIRulesChatModal 内嵌套 Menu/Popover；floating-ui 的 flip/shift 默认以 clippingAncestors 为边界，会自动翻转/平移避免越界，尚未找到实际被裁剪的路径。另有 zIndex 1200 被困在弹窗层叠上下文、与挂 body 的 Select（1300）层级不一致的问题。
- 影响: 一旦弹窗内浮层尺寸超过弹窗边界即可能被裁剪；层级不一致在多层浮层叠加时可能造成遮挡。属低概率的加固项。
- 建议: 将 Menu/Popover 统一 Portal 到 `document.body` 或专用顶层容器并使用更高 zIndex（如 1400），同时处理 Ark Dialog 的 `closeOnInteractOutside`/focus trap 将 body 浮层视为外部交互的问题；或取消 `Dialog.Content` 的持久 transform/overflow 约束。

### [P3] [UI(12)] 弹窗表面样式大量硬编码阴影/圆角，与主题 token 脱节（待确认）
- 位置: src/components/layout/OverviewHopup.tsx:309
- 现状: OverviewHopup.tsx:304/309、SnapshotFileHopupModal.tsx:400-413、WorkbenchFilterModal.tsx:133/138、WorkbenchSettingsModal.tsx:74/79、FeedbackHost.tsx:111/114、RuleHitHopup.tsx:203/209、RuleImportModal.tsx:51-52 等均内联 `boxShadow`/`borderRadius`。但所有弹窗都使用 ui/dialog 的 `Dialog.Content`（className 固定含 `sr-dialog-content`），globals.css:71-74 的 `.sr-dialog-content { border-radius: var(--radius-dialog, 12px) !important; box-shadow: var(--shadow-dialog) !important; }` 已覆盖这些非 `!important` 内联值，运行时主题切换不会出现所述不一致；drawer 模式的 `!important` 规则则按 `data-dialog-layout` 设计接管宽度/边框。
- 影响: 当前用户可见影响很小，主要是死代码与维护风险（未来去掉 `!important` 时会暴露不一致），以及个别子元素 `calc(1rem - 1px)` 与强制 12px 圆角的轻微错位。
- 建议: 把弹窗表面样式收敛到 `.sr-dialog-content` 与 `--shadow-dialog`、`--radius-dialog` token，移除各弹窗内联 `boxShadow`/`borderRadius`；需要经典居中的弹窗显式声明 `data-dialog-layout="classic"`。

## 可访问性

### [P1] [A11Y(1)] [已修复] 主题强调色、弱化文字与语义提示色对比度不足，多个主题低于 WCAG AA
- 位置: src/app/globals.css:770
- 现状: park-light 的 `--accent-solid: #e93d82` 配 `--accent-fg: #ffffff`（763-770），白字对比度约 3.85:1；everforest-light-hard 的 `#8da101` 配白字（921-928）约 2.90:1；everforest-light 的 `#7b8f12` 配白字（973-980）约 3.63:1。这些 token 用于 `button.tsx:33-36` 的 solid 按钮、`badge.tsx:16-19` 的 solid 徽标、`AppSidebar.tsx:288` 的激活导航项和 `AIPage.tsx:3240-3248` 的发送按钮，字号多为 0.7–0.85rem。弱化文字同样不达标：everforest-light-hard `--text-muted: #829181` 对 `--bg-card: #fffbef` 为 3.21:1（918/905），everforest-light 的 `#7f8d84` 对 `#fdf9ec` 为 3.30:1（970/957），everforest-light-soft 为 3.05:1（1023/1009），catppuccin-latte 为 4.37:1（1297/1283）。
- 影响: 主按钮、徽标和说明文字在默认及浅色主题下达不到普通文本 4.5:1（部分甚至低于大字 3:1），低视力或强光环境下难以辨认。
- 建议: 在主题解析时按白色与深色前景中对比度较大者计算 `--accent-fg`，浅色强调色或改用深色前景、或加深 `--accent-solid`；注意现有 `themes.ts:472` 的 `L > 0.35` 阈值会把 `#8da101`（相对亮度约 0.31）判为浅色而选白字，单靠 `getContrastFg` 不够，应以实测对比度取优。把浅色主题的 `--text-muted` 调深到 ≥4.5:1（如 Everforest 系列约 `#5f6d64`、Latte 约 `#5c5f77`），并增加对比度自动校验。

### [P1] [A11Y(2)] [已修复] 多处按钮内联 `color: "#fff"` 覆盖 `--accent-fg`，深色主题下文字几乎不可读
- 位置: src/components/process/ProcessBentoView.tsx:478
- 现状: `style={{ width: "100%", backgroundColor: "var(--accent-solid)", color: "#fff", fontWeight: 600 }}`；`button.tsx:33-36` 对 `variant="solid"` 已设置 `color: var(--accent-fg, #ffffff)`，但内联样式优先级更高。同型写法见 `ProcessPage.tsx:1416-1420`、`TabTreeView.tsx:226-228`、`DiffHopupModal.tsx:313-314`、`AIDiffModal.tsx:471-472`；`FeedbackHost.tsx:165` 的危险确认按钮为 `var(--danger)` + `#fff`。
- 影响: everforest-dark 定义 `--accent-solid: #a7c080; --accent-fg: #232a2e`（globals.css:1127-1134），白字对比度约 2.0:1，而 token 前景约 7.3:1；catppuccin mocha（1509-1515）、nord（1231-1237）同样中招，主 CTA（开始聚拢、预览自定义流水线、导入 JSON 等）文字几乎不可读。危险按钮白字对默认 `--danger: #e5484d` 约 3.9:1，全仓也没有 `--danger-fg` token。
- 建议: 移除内联 `color: "#fff"`，统一使用 `var(--accent-fg)` 或直接改用 `Button variant="solid"` 的 token；危险按钮新增并使用 `--danger-fg`。

### [P1] [A11Y(3)] [已修复] TabTreeView 行级 `onKeyDown` 未区分事件来源，劫持展开按钮、复选框和行尾按钮的键盘操作
- 位置: src/components/editor/TabTreeView.tsx:410
- 现状: 行容器在 `onKeyDown` 中对 `Enter`/`" "` 直接 `preventDefault()` 并调用 `selectTab(node.id, ...)`，未检查 `e.target`/`e.currentTarget`；子控件（展开按钮 461-464、Checkbox 493、AI 标签按钮 581-584、复制/打开按钮 650/667）只绑定了 `onClick` 的 `stopPropagation`，无法阻止 keydown 冒泡。
- 影响: 键盘用户在展开箭头、复选框隐藏 input、标签按钮或复制/打开按钮上按 Enter/Space 时，事件先冒泡到行容器被拦截，既阻止原生激活/勾选，又把选择集改成单选（`useSnapshotStore.ts:606-626` 单选时先 clear），复选框上按空格尤其违背原生语义。
- 建议: 处理行级快捷键前先判断 `if (e.target !== e.currentTarget) return;`（或排除 `closest('button, input, [role="checkbox"]')` 的后代），把嵌套控件的键盘行为交还控件自身。

### [P1] [A11Y(4)] [已修复] 移动端侧栏抽屉缺少 dialog 语义、焦点陷阱、滚动锁定与焦点归还
- 位置: src/components/layout/AppSidebar.tsx:214
- 现状: `isMobile` 分支渲染普通 `<aside className="sr-drawer-panel" ...>`（214-238），遮罩为 `<div className="sr-drawer-backdrop" onClick={() => setMobileDrawerOpen(false)} ...>`（942-952，条件渲染见 939-955）；无 `role="dialog"`、`aria-modal`、打开时聚焦首项、Tab 循环、关闭归还焦点、body 滚动锁或对主内容的 `inert`/`aria-hidden`。全文件仅 121-130 行监听 Escape，`globals.css:1998-2004` 仅有动画样式；触发按钮在 36-53（`SidebarDrawerTrigger`）。
- 影响: 键盘与读屏用户打开抽屉后焦点仍留在主内容，可 Tab 到遮罩后的页面；关闭后焦点丢失；读屏不会宣布抽屉打开，也无法识别其为模态层。影响 <768px 移动视口，对键盘/读屏用户属阻断性缺陷。
- 建议: 复用 Ark UI `Dialog`/`Drawer`，或给 aside 加 `role="dialog" aria-modal="true" aria-label="导航"`；打开时聚焦首个可交互项并循环 Tab，锁定 body 滚动并对主内容设 `inert`，关闭时把焦点还给 `SidebarDrawerTrigger`，给遮罩加 `aria-hidden`。

### [P1] [A11Y(5)] [已修复] 大量弹窗关闭按钮与图标工具按钮无 `aria-label`/`title`，读屏只读出“按钮”
- 位置: src/components/editor/WorkbenchFilterModal.tsx:170
- 现状: `<Dialog.CloseTrigger asChild><Button variant="ghost" size="xs" pill ...><X size={15} /></Button></Dialog.CloseTrigger>`；`Dialog.CloseTrigger` 直接转发 Ark UI（`dialog.tsx:247`，Ark 的 `getCloseTriggerProps` 不注入名称），`button.tsx:92` 仅在子元素是字符串或传了 `title` 时才生成 `aria-label`。同型按钮见 `WorkbenchSettingsModal.tsx:97-107`、`OverviewHopup.tsx:273-275` 与 334-338、`SnapshotFileHopupModal.tsx:494-498`、`DiffSettingsModal.tsx:142-146`、`MicroClusterInspectorModal.tsx:153-157`、`ProcessPage.tsx:1205-1215`、`RuleEditorModal.tsx:218-222`、`RulesSettingsHopup.tsx:97-101`、`AddProviderModal.tsx:584-588`、`AIMergeReportModal.tsx:533-537`、`AIModelSettingsHopup.tsx:341-345`、`BlueprintCanvasModal.tsx:515-519`、`AIRulesChatModal.tsx:989-993`、`FeedbackHost.tsx:130-138`；另有 `BatchBar.tsx:247-257` 的取消选择 X（只有 Tooltip）、`SearchFilter.tsx:568-581` 的设置齿轮、`AIPage.tsx:1664-1678` 的撤销按钮（仅 Tooltip）。
- 影响: 弹窗关闭与关键工具按钮没有可访问名称，读屏/语音控制用户无法定位“关闭”“撤销”“工作台设置”；同仓 `RuleImportModal.tsx:77`、`RuleHitHopup.tsx:271-272` 已正确标注，行为不一致，属 WCAG 4.1.2 失败。
- 建议: 在 `Dialog.CloseTrigger` 封装层统一注入默认 `aria-label="关闭"` 并允许调用方覆盖；为上述每个图标按钮补 `aria-label`（取消选择、工作台设置、关闭筛选、撤销等），图标加 `aria-hidden`；Tooltip 只提供描述，不能替代名称。

### [P1] [A11Y(6)] [已修复] 核心操作绑定在不可聚焦的 `div`/SVG `circle`/`span` 上，键盘与读屏无法触发
- 位置: src/components/layout/OverviewHopup.tsx:634
- 现状: 多处核心交互只有鼠标事件，无 `role`、`tabIndex`、`onKeyDown` 或状态属性：环形图分段 `<circle ... onClick={() => jumpToWorkbench({ container: c.id })}>`（634-648）；规则卡片 `<div draggable={isDragReady} onClick={() => onToggle(rule.id)}>` 是唯一启停入口（`RulesPage.tsx:121-142`），拖拽把手为 `<span onMouseDown=...>`（295-315），而同页双栏 `RulesSplitList.tsx:482-490` 的把手已是 button 并支持 ArrowUp/ArrowDown；模型行 `AIModelDropdown.tsx:208-263`；历史会话行 `AIPage.tsx:1776-1796`；合并报告分类头 `AIMergeReportModal.tsx:715-761`；对比树节点 `AIDiffModal.tsx:1244-1287`；Diff 树节点 `DiffHopupModal.tsx:946-959`；微簇行 `MicroClusterInspectorModal.tsx:354-373`；主题家族卡片 `SettingsPage.tsx:1176-1191`（`selectThemeFamily` 仅此一处调用）。
- 影响: 键盘用户无法切换会话、选择模型、启停规则、展开差异/微簇节点或选择主题家族；读屏得不到按钮/展开/选中状态（无 `aria-expanded`/`aria-pressed`）；点击规则卡片任意位置（标题、徽标、条件 chip）都会切换启停，误触概率高。违反 WCAG 2.1.1 / 4.1.2。
- 建议: 行/卡片改原生 `<button type="button">`，或补 `role="button"`、`tabIndex={0}` 与 Enter/Space 处理；折叠项补 `aria-expanded`，选中项补 `aria-pressed`/`aria-current`。规则卡片内放显式 `Switch`/`Checkbox` 并阻止冒泡，拖拽把手改为 button 并复用 `RulesSplitList` 的键盘调序；环形图分段可依赖已有可聚焦图例按钮（674-704）并给分段加等价名称。

### [P2] [A11Y(7)] [已修复] 规则编辑器色块、匹配模式和删除条件按钮缺少可访问名称与选中状态
- 位置: src/components/rules/RuleEditorModal.tsx:275
- 现状: `COLOR_SWATCHES.map` 渲染的原生 `<button>` 无 `aria-label`/`title`/`aria-pressed`，仅用边框表达选中（275-289）；AND/OR 按钮（357-384）无 `aria-pressed` 或 radiogroup 语义；删除条件 `Button` 仅含 `<Trash2 size={13} />`，未传 `title` 时 `button.tsx:92` 不会生成 `aria-label`（464-473）；242/255 的 `<label>` 无 `htmlFor`，245/258 的 Input 无 `id`/`aria-label`。
- 影响: 读屏用户无法识别控件用途与当前选中的颜色/匹配模式，删除条件按钮无名称；名称、阈值输入框与标签未关联，聚焦时只听到“编辑框”。
- 建议: 色块加 `aria-label={`颜色 ${c}`}` 与 `aria-pressed`；匹配模式改用 `radiogroup`/`role="radio" aria-checked` 或 `aria-pressed`；删除按钮补 `aria-label={`删除条件 ${idx + 1}`}`；label 加 `htmlFor`、Input 加对应 `id`。可复用同仓 `RuleInspectorBody.tsx:519-539、558-577` 已采用的 ariaLabel/title 写法。

### [P2] [A11Y(8)] [已修复] 虚拟化树视图的 ARIA tree 键盘模式不完整，滚动会丢失焦点
- 位置: src/components/editor/TabTreeView.tsx:404
- 现状: 每行 `<div role="treeitem" ... tabIndex={0} ...>`（399-418）均可 Tab 聚焦，键盘仅处理 Enter/Space 与 ArrowLeft/Right，无 ArrowUp/ArrowDown/Home/End，也无 roving tabindex；272-334 虚拟化只渲染 `[startIndex, endIndex)` 窗口，容器 `role="tree"`（288-289）无 `aria-activedescendant`。
- 影响: 树内可能有数百行，键盘用户需逐行 Tab；滚动导致当前聚焦行被卸载后焦点回落到 `body`，不符合 WAI-ARIA TreeView 模式。
- 建议: 实现 roving tabindex（仅活动行 `tabIndex={0}`），补 ArrowUp/ArrowDown/Home/End 导航；记录 active id，在虚拟窗口变化后恢复焦点，或改用 `aria-activedescendant`。

### [P2] [A11Y(9)] [已修复] 导入校验的错误/警告/成功提示文字在浅色主题下对比度不足
- 位置: src/components/settings/ConfigImportModal.tsx:295
- 现状: 错误框使用 `backgroundColor: "var(--danger-subtle)"` + `color: "var(--danger)"`（293-295、499-501），警告框使用 `var(--warning-subtle)` + `var(--warning)`（315-317、525-527）；park-light token（globals.css:16-29、773-776）下 warning 约 2.81:1、danger 约 3.35:1、success 约 2.79:1，正文仅 0.75rem（305/511/537）。
- 影响: 默认 Park Light 主题下，导入失败原因、覆盖警告等关键信息难以辨认，影响信息传达。
- 建议: 为浅色主题增加更深的语义文本 token（`--danger-text`/`--warning-text`/`--success-text`），或改为 `color-mix(in srgb, var(--warning) 65%, var(--text-main))` 之类保证 ≥4.5:1 的写法；不要把 500 级色直接当正文色。

### [P2] [A11Y(10)] [已修复] 设置页模型输入是自建无键盘支持的 combobox，API 配置表单标签未与输入框关联
- 位置: src/components/settings/SettingsPage.tsx:1774
- 现状: 裸 `<input type="text" ... onFocus={() => setModelDropdownOpen(true)} />`（1774-1804）无 `role="combobox"`、`aria-expanded`/`aria-controls` 或 `onKeyDown`；下拉项是 `<div key={m} onClick={...}>`（1928-1940），无 `role="option"`/`tabIndex`；1613/1738/2092 的 `<label>API Base URL</label>`、`<label>模型名称</label>`、`<label>API Key ...</label>` 均无 `htmlFor`，对应输入框无 `id`/`aria-label`（`input.tsx:8-27` 透传 props，可加 id）。
- 影响: 键盘用户无法用方向键/Escape/Enter 操作模型下拉，读屏听到的是无标签输入框和无角色可点击 div，难以完成供应商配置。1807 行展开按钮虽有 `title` 可兜底名称，但缺失 `aria-expanded`/`aria-haspopup`。
- 建议: 模型选择改用 Ark UI `Select`/`Combobox`，或补全 combobox/listbox 角色、`aria-expanded` 与键盘处理；为每个 label 加 `htmlFor` 并在 Input/裸 input 上加对应 `id` 或 `aria-label`。

### [P2] [A11Y(11)] [已修复] 设置页“导入配置/规则”用 label 模拟按钮且隐藏 input，键盘无法触发
- 位置: src/components/settings/SettingsPage.tsx:3190
- 现状: `<label title="..."> ... <input type="file" accept=".json" onChange={handleImportAll} style={{ display: "none" }} /></label>`（3190-3220），label 无 `tabIndex`/`role`/`onKeyDown`，input 为 `display:none` 不在 Tab 顺序中。
- 影响: 键盘用户无法聚焦或回车打开文件选择器，读屏也无法识别为按钮；设置页的配置备份导入只有此入口，纯键盘操作不可用。
- 建议: 改为普通 `<Button onClick={() => importInputRef.current?.click()}>`，file input 用 ref 隐藏并由按钮触发，与 `RulesPage.tsx:868-872` 的正确模式一致。

### [P2] [A11Y(12)] [已修复] 大量表单控件仅靠 `placeholder` 或未关联的 `<label>`，缺少可访问名称
- 位置: src/components/ai/AddProviderModal.tsx:302
- 现状: `<label style={{...}}>供应商名称</label><Input type="text" ... placeholder="例如: DeepSeek / OpenAI / Ollama" />`（302-311），label 无 `htmlFor`、Input 无 `id`/`aria-label`；同类见同文件 334-355、391-415，`AIModelSettingsHopup.tsx:736-786`，`SnapshotFileHopupModal.tsx:579-585`（过滤变更标签）、836-849（粘贴文本）、1234-1243（导出文件名），`RulesPage.tsx:932-938`（规则搜索）与 980-993（测试 URL/标题），`DiffHopupModal.tsx:364-370`，`MicroClusterInspectorModal.tsx:251-264`（搜索框，清空按钮 266-279 只有图标），`DiffSettingsModal.tsx:324-331、337-350`（仅旁置 span），`AIMergeReportModal.tsx:638-644`，`AIDiffModal.tsx:501-507`，`SettingsPage.tsx:1704-1713、2095-2102、2279-2292`。
- 影响: 读屏聚焦输入框时只听到“编辑框”或 placeholder（输入后即消失），无法知道字段用途；语音控制无法按标签定位；密码/API Key 字段尤其受影响。
- 建议: 给 `<label>` 加 `htmlFor` 并为 Input 加对应 `id`，或直接传 `aria-label`（参考 `RulesSplitList.tsx:1218-1225`）；搜索/清空等工具控件同样补名称。
- 关闭说明: 由工单 15、17、18 按文件范围共同关闭（AddProviderModal/SettingsPage/AIPage 由 18、17 覆盖；规则、Diff、弹层与搜索控件由 15 覆盖；AIModelSettingsHopup/AIMergeReportModal 由 17 覆盖）。

### [P2] [A11Y(13)] [已修复] 选中/切换类按钮未暴露 `aria-pressed`，状态只能靠颜色判断
- 位置: src/components/editor/WorkbenchSettingsModal.tsx:121
- 现状: 布局选项 `<button key={opt.id} type="button" onClick={() => setUISettings({ workbenchPanelLayout: opt.id })} style={{ borderColor: active ? "var(--accent-solid)" : "var(--border-subtle)" }}>`（121-145）无 `aria-pressed`；同类：`SnapshotFileHopupModal.tsx:1129-1151`（导出范围）、`ProcessPage.tsx:1226-1253`（流水线预设卡）、`DiffHopupModal.tsx:330-347`（视图切换）与 408-427（粒度）、`MicroClusterInspectorModal.tsx:295-313`（筛选胶囊）、`WorkbenchView.tsx:192-210`（面板项）、`AddProviderModal.tsx:274-297`（快捷模板）与 320-330（协议）、`AIPage.tsx:3142-3160`（排除面板）。
- 影响: 读屏用户无法得知当前选中哪一项，只能听到一串相似按钮；筛选与切换对色觉障碍用户不友好。
- 建议: 为切换按钮补 `aria-pressed={active}`；互斥单选组改用 `role="radiogroup"` + `role="radio" aria-checked` 或复用已有 `SegmentGroup`；面板项可用 `aria-current`。`AppSidebar.tsx:360/382/463`、`SnapshotFileHopupModal.tsx:1164` 已有正确写法可参考。
- 关闭说明: 由工单 15、17、18 按文件范围共同关闭（AddProviderModal/SettingsPage 由 18；Workbench/Process/Diff/规则弹层由 15；AIPage 排除面板由 17）。

### [P2] [A11Y(14)] [已修复] Toast 无 `aria-live`/`role="status"`，确认弹窗正文未绑定 `Dialog.Description`
- 位置: src/components/ui/FeedbackHost.tsx:39
- 现状: Toast 容器 `<div style={{ position: "fixed", ... zIndex: 300, pointerEvents: "none" }}>`（38-51）无 `role`/`aria-live`；确认弹窗正文是普通 `<div>`（141-143），未使用 `dialog.tsx:234-246` 已提供的 `Dialog.Description`，也没有 `aria-describedby`；关闭 X（130-138）无名称。
- 影响: 保存/撤销/导入成功、AI 失败等反馈不会被读屏播报；打开危险确认框时只读标题，不读“将删除 N 项”等后果说明，增加误确认风险。
- 建议: 给 Toast 栈加 `role="status" aria-live="polite"`（错误项用 `role="alert"`/`aria-live="assertive"`）；正文改为 `<Dialog.Description>` 或加 `id` 并由 `aria-describedby` 关联；关闭按钮补 `aria-label`。

### [P2] [A11Y(15)] [已修复] AI 对话消息流缺少 `role="log"`/`aria-live`，流式回复不会被读屏播报
- 位置: src/components/ai/AIPage.tsx:2197
- 现状: `{aiChatMessages.map((msg) => { ... })}` 直接渲染在普通滚动容器内（2197-2198），无 `role="log"`、`aria-live`、`aria-busy`；2626-2668 的生成中区域也无 `role="status"`；`AIRulesChatModal.tsx:997-1008` 同样无 live 区域。全文件检索 `aria-live`/`role="log"`/`role="status"`/`aria-busy` 均无结果。
- 影响: 读屏用户在发送问题后听不到生成状态和流式回复，长回答完成后也无提示，只能手动浏览。
- 建议: 消息列表加 `role="log" aria-live="polite" aria-relevant="additions text"`，生成中状态用 `role="status"`，失败用 `role="alert"`。

### [P2] [A11Y(16)] [已修复] 添加供应商的模型下拉仅绑定 `onMouseDown`，键盘无法选择已获取模型
- 位置: src/components/ai/AddProviderModal.tsx:485
- 现状: 选项 `<button key={m} type="button" onMouseDown={(e) => { e.preventDefault(); setModel(m); setIsSearchingModel(false); setIsModelDropdownOpen(false); }} ...>`（485-515）无 `onClick`；输入框 `onBlur` 用 `setTimeout(..., 160)` 关闭下拉（398-403）；展开按钮同样只绑 `onMouseDown`（417-447）。
- 影响: 键盘 Enter/Space 触发的是 `click` 而非 `mousedown`，无法选中模型；Tab 离开输入框 160ms 后下拉卸载、焦点丢失。输入框虽可手打模型名，但无法键盘浏览已获取列表。
- 建议: 改为 `onClick` 选择，使用 Ark UI `Select`/`Combobox`，或补 `role="listbox"/"option"` + ArrowUp/ArrowDown/Enter/Esc；下拉关闭放到容器 `onBlur` 中判断 `relatedTarget`，不要用定时器；展开按钮补 `aria-label`/`aria-expanded`。

### [P2] [A11Y(17)] [已修复] 侧边栏对话历史行把 Button/Input 嵌套在 Button 内，属于非法交互嵌套
- 位置: src/components/layout/AppSidebar.tsx:456
- 现状: 外层 `<Button className="sr-sidebar-subitem">` 在编辑态渲染原生 `<Input>`（481-505），并包含保存/编辑/删除三个 `Button`（544/558/573）；`<button>` 的内容模型不允许交互内容。
- 影响: button/input 嵌套属非法 HTML，聚焦与屏幕阅读器语义混乱；重命名输入框与外层行操作互相干扰。（点击输入框冒泡已由 485 行 `stopPropagation` 与 466-470 的 `if (!isEditing)` 缓解。）
- 建议: 外层改为 `<div>` 承载行点击并补 `role`/`tabIndex` 与键盘处理，内部 Input 与操作按钮独立渲染；补 `aria-current`/`aria-pressed`。可参照 `AIPage.tsx:1776-1823` 的 div 行实现。

### [P3] [A11Y(18)] [已修复] 减少动态效果覆盖不完整：`prefers-reduced-motion` 遗漏进度条、加载与指示器动画
- 位置: src/app/globals.css:2397
- 现状: `@media (prefers-reduced-motion: reduce)`（2397-2423）未覆盖 `.sr-progress [data-part="range"][data-state="indeterminate"]` 的无限动画（350-352）、`.animate-spin`（1961-1962）、`.sr-switch` thumb 过渡（423）、`.sr-tabs`/`.sr-segment-group` 指示器过渡（489-491、520-522），`collapsible.tsx:108-109` 的内联网格过渡也不在其中；`data-motion-mode="reduced"` 下 `dialog.tsx:161` 的 230ms 高度动画与 160/180ms 过渡仍完整播放。
- 影响: 开启系统“减少动态效果”或在设置中选择 reduced 后，进度条仍持续滑动、加载图标仍旋转、弹窗高度仍平滑变化，可能引发眩晕或不适。（`data-motion-mode="off"` 已由 2461-2468 的全局 `!important` 压成瞬时，且有意保留 `.animate-spin` 作为加载指示，非本项缺口。）
- 建议: 在媒体查询与 reduced 模式中补齐 `.sr-progress`、`.animate-spin` 之外的相关过渡（按产品意图决定加载图标）、`.sr-switch`/`.sr-tabs`/`.sr-segment-group` 指示器及 collapsible 过渡；`dialog.tsx` 读取 `data-motion-mode`，在 reduced 时跳过高度动画或把时长降为 0。
- 关闭说明: 已在 `@media (prefers-reduced-motion: reduce)` 与 `[data-motion-mode="reduced"]` 中补齐 `.sr-progress`、`.sr-switch` thumb、`.sr-tabs`/`.sr-segment-group` 指示器；`dialog.tsx` 同步读取 `data-motion-mode` 并在 reduced/off 时跳过高度动画（按产品意图保留 `.animate-spin` 加载指示）。

### [P3] [A11Y(19)] [已修复] HorizontalStrip 的 `aria-label` 落在无 role 的 div 上，展开按钮缺 `aria-expanded` 且平滑滚动无视减少动效
- 位置: src/components/ui/horizontal-strip.tsx:81
- 现状: `<div aria-label={ariaLabel} data-expanded={...} className="sr-hstrip">`（81-86）没有 `role`，普通 div 上的 `aria-label` 不会作为区域名称暴露；展开按钮只有 `title`（148-173），缺 `aria-expanded`/`aria-controls`；`scrollIntoView({ behavior: "smooth" })` 与 `scrollBy({ left: delta, behavior: "smooth" })`（64、69）写死 smooth。
- 影响: 读屏不会播报区域名称，也感知不到展开状态；减少动效用户在横向滚动时仍看到平滑动画。
- 建议: 给容器加 `role="region"`（或 `role="group"`）与 `aria-label`；展开按钮补 `aria-expanded={expanded}` 与 `aria-controls`；滚动前检测 `prefers-reduced-motion`/`data-motion-mode`，为真时用 `behavior: "auto"`。
- 关闭说明: 容器补充 `role="region"`；展开按钮补充 `aria-expanded={expanded}` 与 `aria-controls={scrollerId}`（`useId()`）；`scrollIntoView`/`scrollBy` 统一尊重 `prefers-reduced-motion` 与 `data-motion-mode`，为 reduced/off 时使用 `"auto"`。

## 架构与更优解

### [P2] [ARCH(1)] 规则归属与资格判定散落多套实现，预览与真实执行已分叉
- 位置: src/services/diffEngine.ts:290、src/components/rules/RuleEditorModal.tsx:99、src/services/aiArchitectRuleAdapter.ts:43
- 现状: diffEngine 在 290-329 行自行遍历 `rulesSettings.rules.filter(rule => rule.enabled)`，处理 matched/action/exempt/阈值（moveToPanel 取 1，其余取 minThreshold），407 行又把 decisions 传给 `applyRulesToTreeNodes`（ruleEngine.ts:471-615）再次处理豁免、阈值与 moveToPanel。资格判定同样多套：RuleEditorModal.tsx:99 写死 `!t.pinned && !isExemptUrl(t.url, t.pinned) && !isGroupTab(t)`，未接收 exemptPinned/exemptInternalPages；diffEngine.ts:58 的 `isTabExempted` 不检查 `isGroupTab`；aiArchitectRuleAdapter.ts:43-56 仅 `if (tab.isGroup) continue`，未走 `isTabEligibleForRules`，也未排除 action 为 exempt 的规则。ADR-0003 要求统一使用该 helper。
- 影响: 规则归属、动作、阈值和资格各有一套实现，已经出现分叉：`treatExistingGroupsAsUnit=false` 时两套逻辑对组标签能否被规则认领不一致；阈值在 diffEngine 中跨面板、去重前统计，在 `applyRulesToTreeNodes` 中单面板、去重后统计。用户关闭置顶页/内置页豁免后，编辑器预览仍排除这些页面，实际执行却会命中，预览数量与结果矛盾；exempt 动作规则还会被 AI 适配器当作规则先验写入 `ruleHintsByCluster`/`matchedTabCount`。
- 建议: 抽取单一规则归属解析器，例如 `resolveRuleOwnership(nodes, rules, options)` 返回每个节点的 owner/action/threshold/保护标记，`computeSnapshotDiff` 与 `applyRulesToTreeNodes` 都消费该结果，删除重复遍历与阈值判断；资格判定统一走 `isTabEligibleForRules`，RuleEditorModal 预览改用 `previewRulesOnTabs` 并透传用户豁免设置；为 diff、tree 应用、编辑器预览和 AI 先验补跨入口一致性测试。

### [P2] [ARCH(2)] AIPage 3388 行、27 个状态与近 500 行 handleSendMessage 耦合，且集群策略/打标流程与 ProcessPage 重复
- 位置: src/components/ai/AIPage.tsx:274（handleSendMessage 见 src/components/ai/AIPage.tsx:864）
- 现状: 文件共 3388 行，274 行 `export function AIPage()`；356-411 行连续 27 个 useState/ref（会话编辑、大纲编辑、grill 选项、blueprint、微簇覆盖等）；`handleSendMessage` 从 864 行延续到 1358 行（约 495 行），混合 outline/refine/streaming/repair/parse/session 流程；362-375 的 `clusterPolicy` 派生与 setter 与 ProcessPage.tsx:156-169 完全重复；ProcessPage.tsx:544-611 与 src/components/editor/BatchBar.tsx:55-88 各自手写 `checkAICallLimits` + `startGlobalAiTagging` + toast，而 src/hooks/useGlobalAiTaggingRunner.ts:52-99 已封装同一套编排；`multiTabClustersCount` 在 AIPage.tsx:3336-3340 与 ProcessPage.tsx:321-324 重复；消息列表与 SchemeTabsGroup/SchemeCard 未独立拆分或稳定 memo。
- 影响: 任一状态变化都重渲染整页；发送流程无法独立单测，会话切换/中止/过期校验已分散在多个 handler 中出现不一致；页面间复制的集群策略、限额流程与计数独立演化，修复容易只覆盖一个入口。
- 建议: 拆出 `useArchitectGeneration`（发送/诊断/中止/流式 trace）、`useArchitectOverrides`、`useLaunchpadScope`、`useChatSessions`，以及 `ChatHistoryMenu`、`OutlineCard`、`GrillCard`、`MessageItem`、`Composer` 子组件并稳定回调；把 clusterPolicy 派生、多标签簇计数和 AI 打标限额流程下沉到共享 hook/store；为状态转换补纯函数测试。

### [P2] [ARCH(3)] sendAIConversationRequest 单函数约 500 行内联三协议，三套 effort 映射已导致 off 重试缺陷
- 位置: src/services/aiService.ts:734
- 现状: `sendAIConversationRequest` 从 734 行到 1235 行，内联 Anthropic（779-886）、Gemini（889-994）、OpenAI（997-1212）三套协议；effort 预算映射分散在 798 行 `effortBudgetMap`、913 行 `geminiBudgets`、1043-1045 行及 1089 行重试分支；请求体多处 `Record<string, any>`（808、838、904、943、1028、1084）。
- 影响: 协议差异、重试、流式解析、超时处理交织在同一函数；1089 行的 off→low 缺陷正是请求与重试两处映射不一致的后果。新增 provider/思考档位或修复 SSE 需同时修改多段分支，各协议也无法独立测试。
- 建议: 拆为 `anthropicAdapter`/`geminiAdapter`/`openaiAdapter`，各自提供 `buildRequest`/`parseResponse`/`parseSSE`，共享重试与 effort 预算转换模块；用判别联合类型替换 `any` 请求体；补 mocked fetch 的协议级与错误重试测试。

### [P2] [ARCH(4)] AIRulesChatModal 内合并函数完整重复两份，且提交路径绕过 ruleCommitActions
- 位置: src/components/rules/AIRulesChatModal.tsx:711（内层重复见 src/components/rules/AIRulesChatModal.tsx:1010）
- 现状: 711-736 行的外层 `handleMergeDraftIntoRule` 与 1010-1035 行在 `messages.map` 内定义的同名函数逐行一致（合并、validateRules、applyChange、setAddedRuleKeys、toast）；内层遮蔽外层后供 1339/1408 的消息卡片使用，外层供 1833 行的编辑器合并使用。664-709 行的 `addSelected` 也手工校验与 `applyChange`，而 ruleCommitActions.ts:191-219、292-311 已提供 `commitRuleAdd`/`commitRuleReplace`/`commitRuleMergeDraft`；RulesPage.tsx:620-626 的 `handleMergeIntoExisting` 又是另一份不校验的合并实现。
- 影响: 修改合并条件、ID、校验或 undo 时须改两份，容易一边生效一边遗漏；内层函数在每次 map 渲染时重新创建并遮蔽外层；三处合并提交与统一 undo 辅助持续分叉。
- 建议: 删除内层定义，统一使用外层稳定 handler（`useCallback` 或提取 hook）；把 `addSelected` 与合并提交迁入 ruleCommitActions 并补行为测试；将 2053 行弹窗内的规则卡片与合并器拆为子组件。

### [P2] [ARCH(5)] schemeQuality 与 aiArchitectEngine 循环依赖，纯评分模块反向依赖引擎
- 位置: src/services/schemeQuality.ts:2
- 现状: schemeQuality.ts:2 `import { computeSchemeCoverage } from "./aiArchitectEngine"`；aiArchitectEngine.ts:47 反向 `import { formatSchemeQualityForArchitect, scoreScheme } from "./schemeQuality"`。`computeSchemeCoverage` 位于 aiArchitectEngine.ts:950-1012，只依赖类型与纯数据。
- 影响: 依赖方向被破坏，纯函数与测试会连带加载 1579 行的引擎及其 AI/适配器依赖；任何一方改为顶层初始化或打包拆包时可能出现初始化顺序/TDZ 问题，也违背 ADR-0001 对只读适配层依赖方向的约定。
- 建议: 将 `computeSchemeCoverage` 及覆盖率计算移到 schemeQuality 或独立 `schemeCoverage.ts`，让 aiArchitectEngine 单向依赖 quality；在 CI 增加 `import/no-cycle` 或 madge 检查。

### [P2] [ARCH(6)] 旧版比例分析/分类/规则生成链路已成无调用死代码，仍保留配置与备份字段
- 位置: src/services/aiService.ts:1658
- 现状: `analyzeTabProportions`（1658）、`classifyTabs`（1765）、`classifyTabsWithRulesOrAI`（1911）、`findSimilarTabsForCategory`（2006）、`pingAIEndpoint`（1265）在 src 内均无调用方；`generateRulesFromCategories`（1828）仅被 tests/aiPromptPolicy.test.ts:173-179 使用；`DEFAULT_PROPORTION_ANALYSIS_PROMPT` 只被该死路径与测试使用；`proportionAnalysisPrompt` 仍保留在 useConfigStore.ts:1041-1043、configBackup.ts:221-223，但 SettingsPage.tsx:101-130 的 `PROMPT_TEMPLATE_ITEMS` 已不再暴露该编辑项。死代码区间约 1658-2080 行（约 420 行），sidebery-tab-editor.md:46 已把清理列为 M5 待办。
- 影响: 约 400 行遗留 AI 逻辑与当前 AI Architect/规则引擎并存，维护者可能误改或误用旧路径；死功能相关 prompt 设置与备份字段继续增加认知和测试成本，aiService 进一步膨胀。
- 建议: 删除或迁入 legacy 模块并迁移/移除相关测试；同步清理 aiPrompts/configBackup/store 中不再使用的 proportion 配置，或明确标注兼容原因；删除时处理 snapshotDataBackup/useSnapshotStore 中 `proportionReport` 字段兼容；CI 引入 knip 检查无用导出。

### [P2] [ARCH(7)] 配置导入存在未使用的平行实现，ConfigImportModal 手写编排绕过统一入口
- 位置: src/store/configBackupActions.ts:59
- 现状: `importConfigJSON`（59）、`applyImportedConfig`（91）、`buildImportedConfigPlan`（150）在 src/tests 中均无调用；ConfigImportModal.tsx:122-152 自行编排 `applyConfigSections` + `setState` + rulesPlan + `useRulesUndoStore`；`applyImportedConfig` 内部同样直接 `setState`（119-121）。tests/configBackupImport.test.ts 导入的是 services/configBackup 的 `applyConfigSections`，未覆盖 configBackupActions。
- 影响: 两套导入流程并存（其中一套完全 dead）却共享部分 service，各自处理 rules/undo/校验；修复 customExemptPatterns 缓存或嵌套规则同步时容易只改一套；未使用导出让人误以为存在受测入口，真实 UI 流程无测试覆盖。
- 建议: 选定并实现单一入口（建议 store action 封装 `applyConfigSections`、rules undo 与副作用），ConfigImportModal 只调用它；删除无人使用的导出；增加 JSON→store 状态的集成测试，验证豁免立即生效与规则可撤销。

### [P2] [ARCH(8)] 备份服务/类型反向依赖 Zustand store，并复制维护思考档位与规则上限常量
- 位置: src/services/configBackup.ts:30
- 现状: configBackup.ts:30-35 以值导入方式从 `@/store/useConfigStore` 引入 `DEFAULT_UI_SETTINGS`、`DEFAULT_AI_CALL_SETTINGS`、`DEFAULT_AI_DROPDOWN_SETTINGS`、`DEFAULT_AI_TAGGING_CONFIG`；types/backup.ts:19 `import type { UISettings } from "@/store/useConfigStore"`；configBackup.ts:128 `REASONING_EFFORTS` 重复 constants/thinkingEffort.ts:4 的 `THINKING_EFFORT_OPTIONS` 值集合；configBackup.ts:148 `MAX_RULES = 2_000` 重复 ruleValidation.ts:38 已导出的 `MAX_RULES_COUNT`。
- 影响: 服务层模块求值时会加载 useConfigStore（连带 zustand/persist、aiService、ruleEngine 等），破坏依赖方向并让纯备份逻辑加载整张 store 图；思考档位或规则上限变更时，UI、备份校验与规则校验可能不一致。`import type` 虽在运行时擦除，但值导入的反向依赖实际存在。
- 建议: 将默认配置、思考档位、规则上限移至 src/constants 或领域模块，由 store 与 configBackup 共同 import；将 UISettings 等类型移到 src/types，服务层只依赖 types/constants；删除重复常量并加单一来源测试。

### [P3] [ARCH(9)] 持久化 merge 使用 any 且未归一化 rulesSettings / aiCallSettings / domainMergeConfig
- 位置: src/store/useConfigStore.ts:877
- 现状: `merge: (persistedState: any, currentState: any)` 返回 `{ ...currentState, ...persistedState, ... }`；仅对 theme/themeFamilyVariants/aiTaggingConfig/uiSettings/aiPrompts 做默认值合并，rulesSettings、aiCallSettings、domainMergeConfig、aiUsageStats 直接沿用 persistedState。addRule（763 行）无防御地访问 `state.rulesSettings.rules`。项目使用固定 v9 key 且未配置 version/migrate，正常写入的数据始终包含这些字段，问题主要在手改或损坏的 localStorage 下触发。
- 影响: 缺少 `rulesSettings.rules` 或新增必填字段（timeoutSeconds/maxHistoryTurns/minIntervalSeconds 等）的旧数据/损坏数据会进入类型声明为必填的 state；`rules.map` 可能抛 TypeError，限流/超时逻辑可能因 undefined 计算异常。useSnapshotStore.ts:1574 的 merge 也存在同类 any 展开（1586 行 `...persistedState`）。
- 建议: 将 persistedState 类型化为 `DeepPartial<ConfigState>`；对 rulesSettings 合并 `DEFAULT_RULES_SETTINGS` 并校验 rules 数组；对 aiCallSettings 合并 `DEFAULT_AI_CALL_SETTINGS` 并校验数值；domainMergeConfig 合并 `DEFAULT_DOMAIN_MERGE_CONFIG`；SnapshotStore 同样做字段级归一化。

### [P3] [ARCH(10)] AIProviderKey / AI_PROVIDERS 类型过宽，丢失供应商键约束
- 位置: src/types/ai.ts:4
- 现状: `AIProviderKey = BuiltinAIProviderKey | "custom" | (string & {})`，其中 `string & {}` 使任意字符串可赋值，类型实际等价于 `string`；`AI_PROVIDERS: Record<string, AIProviderPreset>`（30 行）使 `AI_PROVIDERS[builtinKey]` 在类型上永不为 undefined，useConfigStore.ts:923-924 的 `const preset = AI_PROVIDERS[builtinKey]; if (!preset) continue;` 成为不可达防御。
- 影响: `switchAIProvider`/`getProviderMeta` 等无法获得内置键的穷尽检查；新增内置键漏配 preset 仍可通过编译；现有守卫掩盖了问题。
- 建议: 用模板字面量或独立类型区分内置/自定义 id；将 AI_PROVIDERS 声明为 `satisfies Record<BuiltinAIProviderKey | "custom", AIProviderPreset>`，并为任意 providerId 查询提供返回 `AIProviderPreset | undefined` 的 helper；让缺失键在编译期报错。

### [P3] [ARCH(11)] 工作台过滤管道在三处重复实现，且两套回退分支实际为死代码
- 位置: src/components/editor/SearchFilter.tsx:190
- 现状: WorkbenchView.tsx:47-97 与 SearchFilter.tsx:112-188 各自维护 allTabs/rulePredicate/combinedPredicate/filterTree/matchCount；panelEntries（WorkbenchView.tsx:99-116）与 panelOptions（SearchFilter.tsx:128-141）逻辑重复。WorkbenchView 始终传入 allTabs/matchCount（138 行）与 filteredTree（275 行），因此 TabTreeView.tsx:104-144 和 SearchFilter.tsx:168-188 的过滤回退分支不会执行。SearchFilter.tsx:190-199 的 `clearFilters` 无任何 JSX 引用，实际清空逻辑在 465-472 行内联重写；TabTreeView.tsx:254-263 与 WorkbenchFilterModal.tsx:111-120 又各写一遍。
- 影响: 修改筛选规则（如新增过滤维度）极易只改一处导致行为漂移；死回退分支与未使用函数增加阅读和维护成本。
- 建议: 抽出 `useWorkbenchFilteredTree` 统一计算 filteredTree、matchCount、panelEntries；移除 TabTreeView/SearchFilter 的死回退分支与未使用的 `clearFilters`，props 改为必填或直接消费 hook；补筛选行为测试。

### [P3] [ARCH(12)] TypeScript strict 关闭且关键边界大量 any/断言，运行时错误无法在编译期暴露
- 位置: tsconfig.json:11
- 现状: tsconfig.json:11 `"strict": false`；aiService.ts:1459 `extractAndParseJSON<T = any>`，1543/1561 行 `as unknown as T` 回退；协议请求体多处 `Record<string, any>`（808、838、904、943、1028、1084、1803）；useSnapshotStore.ts:1574 的 `merge: (persistedState: any, ...)` 在 1586 行直接展开未校验的持久化数据。
- 影响: null/undefined、未校验的 AI JSON、旧版持久化数据都可绕过类型检查进入核心流程；本次发现的导入、恢复、重试类问题在重构时缺乏编译期保护，备份字段改名也难以及时发现。
- 建议: 分阶段开启 noImplicitAny/strictNullChecks（可先覆盖 services/store）；将 AI 响应、localStorage、备份文件输入改为 `unknown` 并做运行时 schema 校验；CI 加入 `tsc --noEmit`，消除 `as unknown as T`。

## 测试缺口

### [P2] [TEST(1)] [已修复] 缺少 test/lint/typecheck 工程入口，关键状态流无自动化测试覆盖
- 位置: package.json:10
- 现状: `scripts`（L5-11）只有 `prepare`/`dev`/`build`/`start`/`lint`，其中 `"lint": "next lint"`，但没有 `test` 或 `typecheck`；`devDependencies`（L22-31）未包含 `eslint` 与 `tsx`，本地 `node_modules/.bin` 也查不到 eslint/tsx/vitest/jest，因此 `npm run lint` 实际无法运行。README.md:27 用 `npx tsx tests/runAll.ts` 跑测试，依赖临时下载。测试本身并非空白：`tests/aiRestructure.test.ts:3-7` 引入了 `useSnapshotStore`/`useConfigStore`，覆盖 `clearAllCache`、会话、undo、`applySnapshotUpdate`，`configBackup.test.ts`、`configBackupImport.test.ts`、`ruleReliability.test.ts`、`ruleSplitCommit.test.ts` 也覆盖配置导入、撤销与主题切换。但 `switchAIProvider`（src/store/useConfigStore.ts:507）、`updateAiGeneration`（src/store/useSnapshotStore.ts:1405）、persist merge、标签任务失效以及 `AIRulesChatModal` 会话持久化在 `tests/` 中均无引用，仓库也没有 `.github` 工作流，这些路径只能靠手测回归。
- 影响: `next lint` 依赖未安装的 eslint，静态检查在本地和 CI 都跑不起来；测试运行需要临时 `npx tsx`，离线或受限网络下不稳定。本次审查涉及的 provider 切换、生成状态更新、persist 合并、会话恢复等回归缺少自动化防线，只能人工验证。
- 建议: 在 package.json 增加 `"test": "tsx tests/runAll.ts"`、`"typecheck": "tsc --noEmit"` 并把 `tsx` 固定进 devDependencies；补装 `eslint` + `eslint-config-next` 使 `lint` 可执行；新增 CI 工作流跑 test/typecheck/lint。优先为 `switchAIProvider`、`updateAiGeneration`、persist merge 与 `AIRulesChatModal` 会话持久化补测试，persist 用 memory storage 隔离；浏览器与 `clusterStability` 脚本继续作为可选脚本而非 CI 必跑项。
- 关闭说明: `test` / `typecheck` 工程入口由第一波工单 00 关闭；关键状态流测试覆盖随各工单回归测试补齐（eslint 与 CI 工作流按 spec Out of Scope 保留现状）。

## 建议的下一步

- 先为 AI 代理路由加 SSRF 防护（目标主机白名单、禁止重定向、拦截内网与云元数据地址）和响应大小上限，同时恢复 SSE 流的超时与客户端断开取消，并复查密钥是否出现在 URL、日志与持久化消息中。
- 对快照相关写路径统一加版本守卫与确认流程：AI 打标/建组、根容器拖拽导入、旧 Diff 回写都必须校验快照身份，并保证撤销栈不被静默清空。
- 先 grill treeOperations 的跨面板父子关系与规则归属语义，收敛 diffEngine、ruleEngine、编辑器预览和 AI 先验的多套判定，再改批量更新代码，避免只修一处。
- 先补最小工程入口（test/lint/typecheck 脚本），优先用纯函数测试覆盖 provider 切换、快照切换竞态、persist rehydrate 与规则合并，让后续重构有回归网。
- 用 React Profiler 和 Performance 面板量化 useSnapshotStore persist、AIPage 流式重渲染、规则热路径三处热点，确认收益后再做分片持久化、memo 稳定化与正则/标准化缓存。
- 分别 grill AIPage 拆分与 aiService 三协议分流两项重构，把发送流程和 effort 映射抽成可单测模块，再基于新结构修既有行为缺陷。