import { SideberySnapshot, SideberyTab, TabTreeNode, SideberyPanel } from "@/types/sidebery";
import { isExemptUrl } from "@/utils/urlHelper";

export interface ParsedSnapshotResult {
  snapshot: SideberySnapshot;
  allSnapshots?: SideberySnapshot[];
  totalTabs: number;
  totalWindows: number;
  warnings: string[];
}

export function validateSnapshotData(data: any): boolean {
  if (!data || typeof data !== "object") return false;
  if (data.windows && typeof data.windows === "object") return true;
  if (Array.isArray(data.tabs) && data.tabs.length > 0) return true;
  if (Array.isArray(data) && data.length > 0 && (data[0]?.windows || data[0]?.tabs)) return true;
  if (Array.isArray(data.snapshots) && data.snapshots.length > 0 && (data.snapshots[0]?.windows || data.snapshots[0]?.tabs)) return true;
  return false;
}

export function isGroupTab(tab: Partial<SideberyTab>): boolean {
  if (tab.isGroup) return true;
  if (!tab.url) return false;
  const lower = tab.url.toLowerCase();
  if (lower.includes("/sidebery/group.html")) return true;
  if (lower.startsWith("about:blank#group")) return true;
  if (lower.startsWith("group:")) return true;
  return false;
}

export function getGroupTitle(tab: Partial<SideberyTab>): string {
  if (tab.customTitle && tab.customTitle.trim()) return tab.customTitle.trim();
  if (tab.title && tab.title !== "Untitled" && !tab.title.startsWith("moz-extension://")) {
    return tab.title.trim();
  }
  if (tab.url && tab.url.includes("#")) {
    const hash = tab.url.split("#")[1];
    if (hash) {
      try {
        return decodeURIComponent(hash).trim();
      } catch {
        return hash.trim();
      }
    }
  }
  return tab.title || "Group";
}

export function parseSnapshot(jsonString: string): ParsedSnapshotResult {
  const warnings: string[] = [];
  let raw: any;

  try {
    raw = JSON.parse(jsonString);
  } catch (err: any) {
    throw new Error(`JSON 解析失败: ${err?.message || "无效的 JSON 格式"}`);
  }

  if (!validateSnapshotData(raw)) {
    throw new Error("无法识别的 Sidebery 快照格式。请确保上传的是有效的 Sidebery 导出快照 JSON。");
  }

  let allSnapshots: any[] = [];
  let targetSnapshot: any;

  if (Array.isArray(raw)) {
    allSnapshots = raw;
    targetSnapshot = raw[raw.length - 1];
  } else if (Array.isArray(raw.snapshots)) {
    allSnapshots = raw.snapshots;
    targetSnapshot = raw.snapshots[raw.snapshots.length - 1];
  } else {
    targetSnapshot = raw;
    allSnapshots = [raw];
  }

  // Detect extension base URL from any existing group tabs
  let extensionBaseUrl = "moz-extension://sidebery-placeholder";

  // Normalize panels from sidebar.panels or panels
  const panels: Record<string, SideberyPanel> = {};
  if (targetSnapshot.sidebar?.panels) {
    Object.assign(panels, targetSnapshot.sidebar.panels);
  }
  if (targetSnapshot.panels) {
    Object.assign(panels, targetSnapshot.panels);
  }

  const normalizedWindows: Record<string, { tabs: SideberyTab[] }> = {};
  let totalTabs = 0;
  let idCounter = 1;

  // Case A: Sidebery v5 native format with raw.tabs as nested array
  const hadRawTabs = Array.isArray(targetSnapshot.tabs);
  if (hadRawTabs) {
    // targetSnapshot.tabs is [ [ section0Tabs, section1Tabs, ... ] ] (windows -> sections/panels)
    targetSnapshot.rawTabsFormat = true;

    for (let wIdx = 0; wIdx < targetSnapshot.tabs.length; wIdx++) {
      const winData = targetSnapshot.tabs[wIdx];
      const winId = String(wIdx + 1);
      const winTabs: SideberyTab[] = [];

      if (Array.isArray(winData)) {
        for (const section of winData) {
          if (Array.isArray(section)) {
            let depthStack: string[] = [];

            for (const t of section) {
              const currentId = t.id != null ? String(t.id) : `tab_${idCounter++}`;
              const depth = typeof t.lvl === "number" ? t.lvl : 0;
              const isGroup = isGroupTab(t);

              if (t.url && t.url.includes("/sidebery/group.html")) {
                const match = t.url.match(/^(moz-extension:\/\/[^/]+)/);
                if (match) {
                  extensionBaseUrl = match[1];
                }
              }

              let parentId: number | string = -1;
              if (depth === 0) {
                depthStack = [currentId];
              } else {
                parentId = depthStack[depth - 1] ?? depthStack[0] ?? -1;
                depthStack[depth] = currentId;
                depthStack.length = depth + 1;
              }

              const tabObj: SideberyTab = {
                id: currentId,
                panelId: t.panelId || "main",
                parentId,
                lvl: depth,
                title: isGroup ? getGroupTitle(t) : (t.title || t.url || "Untitled"),
                url: t.url || "",
                pinned: !!t.pinned,
                containerId: t.containerId,
                customTitle: t.customTitle ?? null,
                customColor: t.customColor ?? null,
                folded: !!t.folded,
                isGroup,
              };

              winTabs.push(tabObj);
            }
          }
        }
      }

      normalizedWindows[winId] = { tabs: winTabs };
      totalTabs += winTabs.length;
    }
  } else if (targetSnapshot.windows && typeof targetSnapshot.windows === "object") {
    // Case B: Snapshot with windows: { "1": { tabs: [...] } }
    const winKeys = Object.keys(targetSnapshot.windows);
    for (const winId of winKeys) {
      const win = targetSnapshot.windows[winId];
      const winTabs: SideberyTab[] = [];

      if (win && Array.isArray(win.tabs)) {
        for (const t of win.tabs) {
          const currentId = t.id != null ? String(t.id) : `tab_${idCounter++}`;
          if (t.url && t.url.includes("/sidebery/group.html")) {
            const match = t.url.match(/^(moz-extension:\/\/[^/]+)/);
            if (match) extensionBaseUrl = match[1];
          }

          const isGroup = isGroupTab(t);
          winTabs.push({
            id: currentId,
            panelId: t.panelId || "main",
            parentId: t.parentId != null ? t.parentId : -1,
            lvl: t.lvl ?? 0,
            title: isGroup ? getGroupTitle(t) : (t.title || t.url || "Untitled"),
            url: t.url || "",
            pinned: !!t.pinned,
            containerId: t.containerId,
            customTitle: t.customTitle ?? null,
            customColor: t.customColor ?? null,
            folded: !!t.folded,
            isGroup,
          });
        }
      }

      normalizedWindows[winId] = { tabs: winTabs };
      totalTabs += winTabs.length;
    }
  } else {
    normalizedWindows["1"] = { tabs: [] };
  }

  // Never retain the raw nested v5 `tabs` array alongside normalized windows:
  // serializeSnapshot rebuilds v5 tabs from windows when rawTabsFormat is set.
  const stripRawTabs = (snapshot: any) => {
    if (!snapshot || typeof snapshot !== "object" || !("tabs" in snapshot)) {
      return snapshot;
    }
    const { tabs: _rawTabs, ...rest } = snapshot;
    return rest;
  };
  const snapshotWithoutRawTabs = stripRawTabs(targetSnapshot);
  const finalSnapshot: SideberySnapshot = {
    ...snapshotWithoutRawTabs,
    panels,
    windows: normalizedWindows,
    extensionBaseUrl,
  };

  return {
    snapshot: finalSnapshot,
    allSnapshots: allSnapshots.map(stripRawTabs),
    totalTabs,
    totalWindows: Object.keys(normalizedWindows).length,
    warnings,
  };
}

export function buildTabTree(tabs: SideberyTab[], warnings?: string[]): TabTreeNode[] {
  if (!tabs || tabs.length === 0) return [];

  const recordWarning = (message: string) => {
    if (warnings) {
      warnings.push(message);
    } else if (typeof console !== "undefined") {
      console.warn(`[snapshotParser] ${message}`);
    }
  };

  const nodeMap = new Map<string, TabTreeNode>();
  const orderedNodes: TabTreeNode[] = [];

  for (const tab of tabs) {
    const stringId = String(tab.id);
    if (nodeMap.has(stringId)) {
      recordWarning(`检测到重复的标签 ID "${stringId}"，已保留首个标签并忽略后续重复项`);
      continue;
    }
    const node: TabTreeNode = {
      id: stringId,
      tab,
      children: [],
      depth: tab.lvl ?? 0,
      isPinned: !!tab.pinned,
      isExempt: isExemptUrl(tab.url, tab.pinned),
      isGroup: isGroupTab(tab),
    };
    nodeMap.set(stringId, node);
    orderedNodes.push(node);
  }

  const parentOf = new Map<TabTreeNode, TabTreeNode | null>();
  for (const node of orderedNodes) {
    const rawParent = node.tab.parentId;
    const parentId =
      rawParent !== undefined && rawParent !== null && rawParent !== -1 && rawParent !== "-1"
        ? String(rawParent)
        : null;
    if (!parentId) {
      parentOf.set(node, null);
      continue;
    }
    if (parentId === node.id) {
      recordWarning(`标签 "${node.id}" 的 parentId 指向自身，已提升为根节点`);
      parentOf.set(node, null);
      continue;
    }
    parentOf.set(node, nodeMap.get(parentId) ?? null);
  }

  // Detect ancestor cycles (A -> B -> A) and promote every node in the cycle
  // to a root so no subtree silently disappears from the tree.
  const cycleNodes = new Set<TabTreeNode>();
  const visitState = new Map<TabTreeNode, 1 | 2>();
  for (const start of orderedNodes) {
    if (visitState.get(start) === 2) continue;
    const path: TabTreeNode[] = [];
    let cursor: TabTreeNode | null = start;
    while (cursor && visitState.get(cursor) !== 2) {
      if (visitState.get(cursor) === 1) {
        const cycleStart = path.indexOf(cursor);
        for (let i = cycleStart; i < path.length; i++) {
          cycleNodes.add(path[i]);
        }
        break;
      }
      visitState.set(cursor, 1);
      path.push(cursor);
      cursor = parentOf.get(cursor) ?? null;
    }
    for (const node of path) visitState.set(node, 2);
  }

  for (const node of cycleNodes) {
    parentOf.set(node, null);
    node.tab = { ...node.tab, parentId: -1, lvl: 0 };
    node.depth = 0;
    recordWarning(`标签 "${node.id}" 处于 parentId 循环中，已提升为根节点`);
  }

  const rootNodes: TabTreeNode[] = [];
  for (const node of orderedNodes) {
    const parentNode = parentOf.get(node) ?? null;
    if (parentNode) {
      parentNode.children.push(node);
    } else {
      rootNodes.push(node);
    }
  }

  const assignDepth = (nodes: TabTreeNode[], depth: number) => {
    for (const node of nodes) {
      node.depth = depth;
      if (node.children.length > 0) assignDepth(node.children, depth + 1);
    }
  };
  assignDepth(rootNodes, 0);

  return rootNodes;
}

export function flattenTabTree(nodes: TabTreeNode[], panelIdFallback = "main"): SideberyTab[] {
  const result: SideberyTab[] = [];

  function traverse(nodeList: TabTreeNode[], currentParentId: number | string, currentDepth: number) {
    for (const node of nodeList) {
      const updatedTab: SideberyTab = {
        ...node.tab,
        parentId: currentParentId,
        lvl: currentDepth,
        panelId: node.tab.panelId || panelIdFallback,
        folded: node.tab.folded,
      };

      result.push(updatedTab);

      if (node.children && node.children.length > 0) {
        traverse(node.children, updatedTab.id, currentDepth + 1);
      }
    }
  }

  traverse(nodes, -1, 0);
  return result;
}

export function serializeSnapshot(
  snapshot: SideberySnapshot,
  compact = false,
  options?: { resetId?: boolean; resetTime?: boolean }
): string {
  // If the original was Sidebery v5 format with tabs: [ [ [ ... ] ] ], reconstruct that format
  const copy: any = { ...snapshot };
  if (options?.resetId) {
    copy.id =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `snap_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
  if (options?.resetTime) {
    copy.time = Date.now();
  }

  if (snapshot.rawTabsFormat) {
    const panelsOrder = snapshot.sidebar?.nav?.filter((p) => p !== "search" && p !== "add_tp") || Object.keys(snapshot.panels || {});
    const windowsArr: any[] = [];

    for (const winKey of Object.keys(snapshot.windows)) {
      const allTabs = snapshot.windows[winKey].tabs || [];
      const sections: any[] = [];

      // Group tabs by panel in order of sidebar nav
      const panelBuckets = new Map<string, any[]>();
      for (const p of panelsOrder) {
        panelBuckets.set(p, []);
      }

      for (const t of allTabs) {
        const pId = t.panelId || "main";
        if (!panelBuckets.has(pId)) {
          panelBuckets.set(pId, []);
        }
        const cleanTab: any = {
          url: t.url,
          title: t.title,
          panelId: t.panelId,
        };
        if (t.lvl && t.lvl > 0) cleanTab.lvl = t.lvl;
        if (t.folded) cleanTab.folded = true;
        if (t.pinned) cleanTab.pinned = true;
        if (t.containerId) cleanTab.containerId = t.containerId;
        if (t.customTitle) cleanTab.customTitle = t.customTitle;
        if (t.customColor) cleanTab.customColor = t.customColor;

        panelBuckets.get(pId)!.push(cleanTab);
      }

      for (const [_, pTabs] of panelBuckets.entries()) {
        if (pTabs.length > 0) {
          sections.push(pTabs);
        }
      }

      windowsArr.push(sections);
    }

    if (snapshot.panels && Object.keys(snapshot.panels).length > 0) {
      copy.sidebar = {
        ...(copy.sidebar || {}),
        panels: {
          ...(copy.sidebar?.panels || {}),
          ...snapshot.panels,
        },
      };
    }

    copy.tabs = windowsArr;
    delete copy.panels;
    delete copy.windows;
    delete copy.rawTabsFormat;
    delete copy.extensionBaseUrl;

    return compact ? JSON.stringify(copy) : JSON.stringify(copy, null, 2);
  }

  return compact ? JSON.stringify(copy) : JSON.stringify(copy, null, 2);
}
