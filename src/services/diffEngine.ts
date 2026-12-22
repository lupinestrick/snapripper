import {
  SideberySnapshot,
  SideberyTab,
  TabTreeNode,
  PanelDiffResult,
  RulesSettings,
  CategorizationRule,
} from "@/types/sidebery";
import { ClusterGranularity, ClusterPolicy } from "@/types/ai";
import { buildTabTree, flattenTabTree } from "./snapshotParser";
import {
  applyRulesToTreeNodes,
  compileRules,
  deduplicateTreeNodes,
  findFirstMatchingRule,
  isTabEligibleForRules,
  type RuleEligibilityOptions,
} from "./ruleEngine";
import {
  applyDomainMergeToTreeNodes,
  DomainMergeConfig,
  extractDomainByMode,
} from "./domainMergeEngine";
import {
  reorganizeTreeIntoCategories,
  determineTargetPanelForCategory,
  pruneEmptyGroups,
  type DedupKeepStrategy,
} from "./treeOperations";
import { localMicroClusters, clusterSnapshotTabs } from "./tabClusterEngine";
import { createIdAllocator, collectIdsFromNodes } from "@/utils/idAllocator";

export type ProcessScope = "current" | "all" | "selected";

export interface ProcessingOptions {
  enableDedup: boolean;
  enableRules: boolean;
  enableDomainMerge?: boolean;
  domainMergeConfig?: DomainMergeConfig;
  enableLocalCluster?: boolean;
  clusterGranularity?: ClusterGranularity;
  clusterPolicy?: Partial<ClusterPolicy>;
  // Explicit tab-level overrides from the micro-cluster inspector: excluded
  // tabs stay ungrouped and renamed clusters use the override as group title.
  excludedClusterTabIds?: string[];
  clusterLabelByTabId?: Record<string, string>;
  enableAICategorize: boolean;
  aiClassificationMap?: Map<string, string>;
  aiCategoryNames?: string[];
  aiCategoryLabels?: ReadonlyMap<string, string>;
  aiCrossPanelCategories?: ReadonlySet<string>;

  // Scope
  scope?: ProcessScope;
  targetPanelIds?: string[];
  currentActivePanelId?: string;

  // Organization settings
  exemptPinned?: boolean;
  exemptInternalPages?: boolean;
  preserveSubtrees?: boolean;
  crossPanelMerge?: boolean;
  createGroupTabs?: boolean;
  dedupKeepStrategy?: DedupKeepStrategy;
  autoCleanEmptyGroups?: boolean;
}

function getEffectivePanelIds(options: ProcessingOptions): Set<string> | null {
  if (options.scope === "current") {
    return new Set(options.currentActivePanelId ? [options.currentActivePanelId] : []);
  }
  if (options.scope === "selected") {
    return new Set(options.targetPanelIds || []);
  }
  return null;
}

/**
 * 将本地微簇聚类应用到当前树中尚未归组的散装节点（保持已有规则组、域名组与父子树完整）
 */
function applyLocalClusterToTreeNodes(
  nodes: TabTreeNode[],
  options: ProcessingOptions,
  extensionBaseUrl: string
): { newNodes: TabTreeNode[]; groupsCreated: number } {
  const preserveSubtrees = options.preserveSubtrees ?? true;
  const createGroupTab = options.createGroupTabs ?? true;
  const granularity = options.clusterGranularity || "balanced";
  const excludedClusterTabIds = new Set(
    (options.excludedClusterTabIds || []).map(String)
  );

  const pinnedOrGrouped: TabTreeNode[] = [];
  const looseNodes: TabTreeNode[] = [];

  for (const node of nodes) {
    const isExemptNode =
      (node.isPinned && (options.exemptPinned ?? true)) ||
      (node.isExempt && !node.isPinned && (options.exemptInternalPages ?? true));
    const isAlreadyGrouped = Boolean(node.isGroup || node.isCategoryHeader);
    const isProtectedSubtree =
      preserveSubtrees && Boolean(node.children && node.children.length > 0);

    if (isExemptNode || isAlreadyGrouped || isProtectedSubtree) {
      pinnedOrGrouped.push(node);
    } else {
      looseNodes.push(node);
    }
  }

  if (looseNodes.length < 2) {
    return { newNodes: nodes, groupsCreated: 0 };
  }

  const looseTabs = looseNodes
    .map((n) => n.tab)
    .filter((t) => !excludedClusterTabIds.has(String(t.id)));
  if (looseTabs.length < 2) {
    return { newNodes: nodes, groupsCreated: 0 };
  }

  const report = clusterSnapshotTabs(
    looseTabs,
    undefined,
    granularity,
    undefined,
    options.clusterPolicy
  );
  const minClusterSize = Math.max(2, options.clusterPolicy?.minClusterSize ?? 2);

  // 仅对包含 >= minClusterSize 个标签的高纯度微簇建立分组，避免出现单页空壳组
  const validClusters = localMicroClusters(report).filter(
    (c) => c.tabCount >= minClusterSize && c.cohesionReason !== "tail_misc"
  );
  if (validClusters.length === 0) {
    return { newNodes: nodes, groupsCreated: 0 };
  }

  // Bucket by cluster identity, never by display label. labelHint is not
  // guaranteed unique (two domain_path / semantic_topic clusters can share the
  // same keywords); using it as a key merged members and then created the same
  // group twice, duplicating tab ids and subtrees in the new snapshot.
  const clusterKeys = validClusters.map(
    (clu, index) => `cluster_${clu.id || index}`
  );
  const tabIdToClusterKey = new Map<string, string>();
  const assignedTabIds = new Set<string>();

  validClusters.forEach((clu, index) => {
    const key = clusterKeys[index];
    for (const tid of clu.tabIds) {
      const idStr = String(tid);
      // A tab must belong to at most one cluster. Ignore duplicates instead
      // of copying the same node into two groups.
      if (assignedTabIds.has(idStr)) continue;
      assignedTabIds.add(idStr);
      tabIdToClusterKey.set(idStr, key);
    }
  });

  const panelIdFallback = looseNodes[0]?.tab.panelId || "main";
  const bucketMap = new Map<string, TabTreeNode[]>();
  const leftoverLoose: TabTreeNode[] = [];

  for (const node of looseNodes) {
    const key = tabIdToClusterKey.get(String(node.id));
    if (key) {
      if (!bucketMap.has(key)) bucketMap.set(key, []);
      bucketMap.get(key)!.push(node);
    } else {
      leftoverLoose.push(node);
    }
  }

  const allocateId = createIdAllocator(collectIdsFromNodes(nodes));
  const clusterHeaderNodes: TabTreeNode[] = [];
  let groupsCreated = 0;
  // Identical labels are disambiguated for display only; identity stays keyed
  // by the cluster object above.
  const labelOccurrences = new Map<string, number>();

  validClusters.forEach((clu, index) => {
    const bucket = bucketMap.get(clusterKeys[index]);
    if (!bucket || bucket.length < 2) {
      if (bucket) leftoverLoose.push(...bucket);
      return;
    }

    const overrideLabel = clu.tabIds
      .map((tid) => options.clusterLabelByTabId?.[String(tid)])
      .find(Boolean);
    const baseLabel = overrideLabel || clu.labelHint || "cluster";
    const occurrence = (labelOccurrences.get(baseLabel) || 0) + 1;
    labelOccurrences.set(baseLabel, occurrence);
    const displayLabel = occurrence > 1 ? `${baseLabel} (${occurrence})` : baseLabel;

    const targetPanel = bucket[0]?.tab.panelId || panelIdFallback;
    const headerId = createGroupTab
      ? allocateId("group_clu")
      : allocateId("cat_cluster");
    const headerUrl = createGroupTab
      ? `${extensionBaseUrl}/sidebery/group.html#${encodeURIComponent(displayLabel)}`
      : `about:blank#cluster=${encodeURIComponent(displayLabel)}`;
    const headerTitle = createGroupTab
      ? displayLabel
      : `📁 [${displayLabel}] (${bucket.length})`;

    const headerTab: SideberyTab = {
      id: headerId,
      panelId: targetPanel,
      parentId: -1,
      lvl: 0,
      title: headerTitle,
      url: headerUrl,
      folded: true,
      isGroup: createGroupTab,
      customTitle: createGroupTab ? null : `📁 [${displayLabel}]`,
    };

    clusterHeaderNodes.push({
      id: headerId,
      tab: headerTab,
      depth: 0,
      isCategoryHeader: true,
      isGroup: createGroupTab,
      categoryName: displayLabel,
      children: bucket.map((child) => ({
        ...child,
        depth: 1,
        tab: {
          ...child.tab,
          panelId: targetPanel,
          parentId: headerId,
          lvl: 1,
        },
      })),
    });

    groupsCreated++;
  });

  return {
    newNodes: [...pinnedOrGrouped, ...clusterHeaderNodes, ...leftoverLoose],
    groupsCreated,
  };
}

export function computeSnapshotDiff(
  snapshot: SideberySnapshot,
  options: ProcessingOptions,
  rulesSettings: RulesSettings
): {
  panelDiffs: PanelDiffResult[];
  newSnapshot: SideberySnapshot;
  totalDeduped: number;
  totalGroupsCreated: number;
} {
  const panels = snapshot.panels || {};
  const primaryWinId = Object.keys(snapshot.windows)[0] || "1";
  const originalTabs = snapshot.windows[primaryWinId]?.tabs || [];
  const existingIds = new Set(originalTabs.map(t => String(t.id)));
  let refineHeaderIndex = 0;
  const allocateRefineHeader = () => {
    let id: string;
    do { id = `group_refine_${++refineHeaderIndex}`; } while (existingIds.has(id));
    return id;
  };
  const effectivePanelIds = getEffectivePanelIds(options);
  const crossPanelMerge = options.crossPanelMerge ?? rulesSettings.crossPanelMerge ?? true;
  const createGroupTabs = options.createGroupTabs ?? rulesSettings.createGroupTabs ?? true;
  const extensionBaseUrl = snapshot.extensionBaseUrl || "moz-extension://sidebery-placeholder";
  const inScope = (panelId: string) => !effectivePanelIds || effectivePanelIds.has(panelId);
  const bucketTabs = (tabs: SideberyTab[]) => {
    const buckets = new Map<string, SideberyTab[]>();
    for (const tab of tabs) {
      const panelId = tab.panelId || "main";
      if (!buckets.has(panelId)) buckets.set(panelId, []);
      buckets.get(panelId)!.push(tab);
    }
    return buckets;
  };
  const originalByPanel = bucketTabs(originalTabs);
  if (effectivePanelIds?.size === 0) {
    return {
      newSnapshot: snapshot,
      totalDeduped: 0,
      totalGroupsCreated: 0,
      panelDiffs: [...new Set([...Object.keys(panels), ...originalByPanel.keys()])].map(panelId => {
        const tabs = originalByPanel.get(panelId) || [];
        const tree = buildTabTree(tabs);
        return { panelId, panelName: panels[panelId]?.name || panelId,
          beforeTabs: tabs, afterTabs: tabs, beforeTree: tree, afterTree: tree,
          addedGroupsCount: 0, dedupedCount: 0 };
      }),
    };
  }
  // Every root and all its descendants form a single movement unit. Never classify
  // a child independently before subtree / native Group protection is applied.
  const units = buildTabTree(originalTabs.map(tab => ({ ...tab })));
  const decisions = new Map<string, CategorizationRule | null>();
  const protectedIds = new Set<string>();
  const treatExistingGroupsAsUnit = Boolean(rulesSettings.treatExistingGroupsAsUnit);
  // 与 applyRulesToTreeNodes / isTabEligibleForRules 共用同一套资格语义
  const ruleEligibility: RuleEligibilityOptions = {
    exemptPinned: options.exemptPinned ?? true,
    exemptInternalPages: options.exemptInternalPages ?? true,
    allowGroupNodes: !treatExistingGroupsAsUnit,
  };
  const compiledRules = options.enableRules ? compileRules(rulesSettings.rules) : [];
  const descendants = (node: TabTreeNode): TabTreeNode[] =>
    [node, ...node.children.flatMap(descendants)];
  for (const unit of units) {
    const members = descendants(unit);
    const firstRule = options.enableRules
      ? findFirstMatchingRule(unit.tab, compiledRules) : null;
    decisions.set(unit.id, firstRule);
    const hasExemptMember = members.some(node =>
      !isTabEligibleForRules(node.tab, ruleEligibility) || (options.enableRules &&
        findFirstMatchingRule(node.tab, compiledRules)?.action?.type === "exempt")
    );
    if (!inScope(unit.tab.panelId || "main") || hasExemptMember ||
        (unit.isGroup && treatExistingGroupsAsUnit)) {
      protectedIds.add(unit.id);
    }
  }
  const candidates = units.filter(unit => !protectedIds.has(unit.id));
  const moveUnit = (unit: TabTreeNode, panelId: string) => {
    for (const member of descendants(unit)) member.tab.panelId = panelId;
  };
  const mergeUnits = (bucket: TabTreeNode[]) => {
    const target = determineTargetPanelForCategory(bucket.map(node => node.tab), bucket[0]?.tab.panelId || "main");
    for (const unit of bucket) moveUnit(unit, target);
  };

  // Resolve rule ownership once against the original panel/container context.
  // Both relocation and grouping consume these exact first-match decisions.
  // Only rules that reach their threshold and actually execute an action own units.
  const effectiveRuleOwnedIds = new Set<string>();
  if (options.enableRules) {
    for (const rule of rulesSettings.rules.filter(rule => rule.enabled)) {
      const matched = candidates.filter(unit => decisions.get(unit.id)?.id === rule.id);
      const action = rule.action?.type || "group";
      if (action === "exempt") continue;
      const threshold = action === "moveToPanel" ? 1 : rule.minThreshold || rulesSettings.defaultMinThreshold || 2;
      if (matched.length < threshold) continue;
      const target = rule.action?.targetPanelId;
      if (target && (action === "moveToPanel" || action === "groupAndMove")) {
        for (const unit of matched) moveUnit(unit, target);
      } else if (crossPanelMerge) {
        mergeUnits(matched);
      }
      for (const unit of matched) effectiveRuleOwnedIds.add(unit.id);
    }
  }

  // A rule-owned unit must not be relocated again by a lower-priority stage.
  const unclaimed = candidates.filter(unit => !decisions.get(unit.id));
  if (crossPanelMerge) {
    if (options.enableAICategorize && options.aiClassificationMap && options.aiCategoryNames) {
      for (const category of options.aiCategoryNames) {
        if (options.aiCrossPanelCategories && !options.aiCrossPanelCategories.has(category)) continue;
        const matched = unclaimed.filter(unit => options.aiClassificationMap!.get(unit.id) === category);
        if (matched.length > 0) mergeUnits(matched);
      }
    }
    const withoutAI = unclaimed.filter(unit => !(options.enableAICategorize &&
      options.aiCategoryNames?.includes(options.aiClassificationMap?.get(unit.id))));
    if (options.enableDomainMerge && options.domainMergeConfig) {
      const buckets = new Map<string, TabTreeNode[]>();
      for (const unit of withoutAI) {
        const key = extractDomainByMode(unit.tab.url, options.domainMergeConfig.matchMode, options.domainMergeConfig.customPattern);
        if (!key) continue;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key)!.push(unit);
      }
      for (const bucket of buckets.values()) {
        if (bucket.length >= (options.domainMergeConfig.minThreshold || 2)) mergeUnits(bucket);
      }
    }
    if (options.enableLocalCluster) {
      const excludedClusterTabIds = new Set(
        (options.excludedClusterTabIds || []).map(String)
      );
      const loose = withoutAI.filter(unit => !unit.isGroup && !unit.isCategoryHeader &&
        !excludedClusterTabIds.has(String(unit.id)) &&
        !((options.preserveSubtrees ?? true) && unit.children.length > 0));
      const byId = new Map(loose.map(unit => [unit.id, unit]));
      const report = clusterSnapshotTabs(
        loose.map(unit => unit.tab),
        panels,
        options.clusterGranularity || "balanced",
        undefined,
        options.clusterPolicy
      );
      const minClusterSize = Math.max(2, options.clusterPolicy?.minClusterSize ?? 2);
      for (const cluster of localMicroClusters(report)) {
        if (cluster.tabCount < minClusterSize || cluster.cohesionReason === "tail_misc") continue;
        const matched = cluster.tabIds.map(id => byId.get(String(id))).filter((unit): unit is TabTreeNode => Boolean(unit));
        if (matched.length >= minClusterSize) mergeUnits(matched);
      }
    }
  }

  const unitsByPanel = new Map<string, TabTreeNode[]>();
  for (const unit of units) {
    const panelId = unit.tab.panelId || "main";
    if (!unitsByPanel.has(panelId)) unitsByPanel.set(panelId, []);
    unitsByPanel.get(panelId)!.push(unit);
  }
  let totalDeduped = 0;
  let totalGroupsCreated = 0;
  const dedupByPanel = new Map<string, number>();
  const output: TabTreeNode[] = [];
  for (const [panelId, panelUnits] of unitsByPanel) {
    let currentTree = panelUnits.filter(unit => !protectedIds.has(unit.id));
    // Empty/invalid scopes must never expand to all panels or normalize user data.
    if (currentTree.length === 0) {
      output.push(...panelUnits);
      continue;
    }
    if (options.enableDedup) {
      // A duplicate parent must not delete an entire protected subtree.
      const preserved = (options.preserveSubtrees ?? true)
        ? currentTree.filter(node => node.children.length > 0) : [];
      const preservedSet = new Set(preserved);
      const result = deduplicateTreeNodes(currentTree.filter(node => !preservedSet.has(node)), {
        keepStrategy: options.dedupKeepStrategy,
        autoCleanEmptyGroups: options.autoCleanEmptyGroups,
      });
      const surviving = new Map(result.newNodes.map(node => [node.id, node]));
      currentTree = currentTree.flatMap(node => preservedSet.has(node) ? [node] : surviving.has(node.id) ? [surviving.get(node.id)!] : []);
      totalDeduped += result.removedCount;
      dedupByPanel.set(panelId, result.removedCount);
    }
    if (options.enableRules) {
      const result = applyRulesToTreeNodes(currentTree, rulesSettings, extensionBaseUrl, decisions, options);
      currentTree = result.newNodes;
      totalGroupsCreated += result.groupsCreated;
    }
    const ruleOwned = currentTree.filter(node => effectiveRuleOwnedIds.has(node.id));
    currentTree = currentTree.filter(node => !effectiveRuleOwnedIds.has(node.id));
    const aiOwned = currentTree.filter(node => options.enableAICategorize &&
      options.aiCategoryNames?.includes(options.aiClassificationMap?.get(node.id)));
    const aiOwnedSet = new Set(aiOwned);
    currentTree = currentTree.filter(node => !aiOwnedSet.has(node));
    if (options.enableDomainMerge && options.domainMergeConfig) {
      const result = applyDomainMergeToTreeNodes(currentTree, options.domainMergeConfig, {
        exemptPinned: options.exemptPinned ?? true,
        exemptInternalPages: options.exemptInternalPages ?? true,
        preserveSubtrees: options.preserveSubtrees ?? true,
        treatExistingGroupsAsUnit: rulesSettings.treatExistingGroupsAsUnit ?? true,
        extensionBaseUrl,
      });
      currentTree = result.newNodes;
      totalGroupsCreated += result.groupsCreated;
    }
    if (options.enableLocalCluster) {
      const result = applyLocalClusterToTreeNodes(
        currentTree,
        { ...options, createGroupTabs },
        extensionBaseUrl
      );
      currentTree = result.newNodes;
      totalGroupsCreated += result.groupsCreated;
    }
    if (options.enableAICategorize && options.aiClassificationMap && options.aiCategoryNames) {
      const result = reorganizeTreeIntoCategories(aiOwned, options.aiClassificationMap, options.aiCategoryNames, {
        categoryLabels: options.aiCategoryLabels,
        allocateHeaderId: options.aiCategoryLabels ? allocateRefineHeader : undefined,
        crossPanelMerge: false,
        createGroupTab: createGroupTabs,
        extensionBaseUrl,
      });
      totalGroupsCreated += result.filter(node => !aiOwnedSet.has(node)).length;
      currentTree = [...result, ...currentTree];
    }
    // Explicit rule actions can move a root outside this panel. Synchronize all
    // descendants before flattening so no cross-panel parent links are emitted.
    for (const node of [...ruleOwned, ...currentTree]) moveUnit(node, node.tab.panelId || panelId);
    const remaining = [...ruleOwned, ...currentTree];
    let remainingIndex = 0;
    // Keep protected nodes in their relative slots instead of moving them ahead
    // of every editable node. For no-op scopes this preserves exact input order.
    for (const node of panelUnits) {
      if (protectedIds.has(node.id)) output.push(node);
      else if (remainingIndex < remaining.length) output.push(remaining[remainingIndex++]);
    }
    output.push(...remaining.slice(remainingIndex));
  }

  const finalOutput = options.autoCleanEmptyGroups
    ? pruneEmptyGroups(output).newNodes
    : output;

  const flattened = flattenTabTree(finalOutput);
  const originalById = new Map(originalTabs.map(tab => [String(tab.id), tab]));
  // Preserve untouched data and ordering only when the flattened result matches
  // the original tabs position by position (id + placement). Comparing by id
  // lookup alone would discard real reorders that keep the same fields.
  const unchanged = flattened.length === originalTabs.length && flattened.every((tab, index) => {
    const old = originalTabs[index];
    return Boolean(old) &&
      String(old.id) === String(tab.id) &&
      old.panelId === tab.panelId &&
      String(old.parentId) === String(tab.parentId) &&
      (old.lvl ?? 0) === tab.lvl;
  });
  const newTabs = unchanged ? originalTabs : flattened;
  const finalByPanel = bucketTabs(newTabs);
  const panelIds = new Set([...Object.keys(panels), ...originalByPanel.keys(), ...finalByPanel.keys()]);
  const panelDiffs: PanelDiffResult[] = [];
  for (const panelId of panelIds) {
    const beforeTabs = originalByPanel.get(panelId) || [];
    const afterTabs = finalByPanel.get(panelId) || [];
    const afterTree = buildTabTree(afterTabs);
    panelDiffs.push({
      panelId,
      panelName: panels[panelId]?.name || (panelId === "main" ? "主面板" : panelId),
      beforeTabs,
      afterTabs,
      beforeTree: buildTabTree(beforeTabs),
      afterTree,
      addedGroupsCount: afterTabs.filter(tab => !originalById.has(String(tab.id)) &&
        (tab.isGroup || String(tab.id).startsWith("cat_") || tab.url.includes("#category="))).length,
      dedupedCount: dedupByPanel.get(panelId) || 0,
    });
  }
  return {
    panelDiffs,
    newSnapshot: unchanged ? snapshot : {
      ...snapshot,
      windows: { ...snapshot.windows, [primaryWinId]: { ...snapshot.windows[primaryWinId], tabs: newTabs } },
    },
    totalDeduped,
    totalGroupsCreated,
  };
}
