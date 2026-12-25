"use client";

import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useConfigStore, AppPage } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { computeSnapshotComposition } from "@/services/snapshotDataService";
import { extractDomain } from "@/utils/urlHelper";
import { shouldSubmitOnEnter } from "@/utils/imeSubmit";
import { getFocusableElements, trapFocusKeyDown } from "@/utils/a11y";
import { confirmAndDeleteAiChatSession } from "@/services/aiChatSessionActions";
import { SnapshotFileHopupModal } from "./SnapshotFileHopupModal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Layers,
  Sparkles,
  SlidersHorizontal,
  Bot,
  Settings,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ChevronsUpDown,
  FileText,
  Menu,
  LayoutList,
  History,
  Edit3,
  Check,
  Trash2,
  Loader2,
} from "lucide-react";

/**
 * 窄屏 / 低 DPI 模式下放在各页面顶栏最左侧的抽屉导航触发按钮。
 */
export function SidebarDrawerTrigger() {
  const { isMobileViewport, setMobileDrawerOpen } = useConfigStore();
  if (!isMobileViewport) return null;

  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      pill
      onClick={() => setMobileDrawerOpen(true)}
      title="打开导航栏"
      style={{ color: "var(--text-main)", padding: "0.35rem", flexShrink: 0 }}
    >
      <Menu size={16} />
    </Button>
  );
}

export function AppSidebar() {
  const {
    activePage,
    setActivePage,
    uiSettings,
    setSidebarCollapsed,
    setIsMobileViewport,
    mobileDrawerOpen,
    setMobileDrawerOpen,
  } = useConfigStore();
  const {
    rawSnapshot,
    rootNodes,
    fileName,
    duplicateUrls,
    panelFilter,
    setActivePanelId,
    aiChatSessions,
    activeChatSessionId,
    generatingAiSessions,
    selectAiChatSession,
    renameAiChatSession,
    setIsOverviewHopupOpen,
  } = useSnapshotStore();
  const [isCompact, setIsCompact] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [overviewHovered, setOverviewHovered] = useState(false);
  const [selectorHovered, setSelectorHovered] = useState(false);
  const [collapseHovered, setCollapseHovered] = useState(false);
  const [snapshotFileModalOpen, setSnapshotFileModalOpen] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitleValue, setEditingTitleValue] = useState("");
  const navGroupRef = useRef<HTMLDivElement>(null);
  const navBtnRefs = useRef<Partial<Record<AppPage, HTMLButtonElement | null>>>({});
  const drawerPanelRef = useRef<HTMLElement | null>(null);
  const lastFocusedBeforeDrawerRef = useRef<HTMLElement | null>(null);
  const [navIndicator, setNavIndicator] = useState<{ top: number; height: number; ready: boolean }>({
    top: 0,
    height: 0,
    ready: false,
  });

  // Responsive screen DPI / width listener
  useEffect(() => {
    const handleResize = () => {
      const w = window.innerWidth;
      if (w < 768) {
        setIsMobile(true);
        setIsMobileViewport(true);
        setIsCompact(false);
      } else {
        setIsMobile(false);
        setIsMobileViewport(false);
        setMobileDrawerOpen(false);
        setIsCompact(w < 1100);
      }
    };

    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [setIsMobileViewport, setMobileDrawerOpen]);

  useEffect(() => {
    setSidebarCollapsed(isMobile || isCompact);
  }, [isMobile, isCompact, setSidebarCollapsed]);

  useEffect(() => {
    if (!isMobile || !mobileDrawerOpen) return;
    const panel = drawerPanelRef.current;
    lastFocusedBeforeDrawerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    if (panel) {
      const focusables = getFocusableElements(panel);
      (focusables[0] ?? panel).focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileDrawerOpen(false);
        return;
      }
      if (e.key === "Tab" && panel) {
        trapFocusKeyDown(panel, e);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousBodyOverflow;
      const restoreTarget = lastFocusedBeforeDrawerRef.current;
      lastFocusedBeforeDrawerRef.current = null;
      if (restoreTarget && document.contains(restoreTarget)) {
        restoreTarget.focus();
      }
    };
  }, [isMobile, mobileDrawerOpen, setMobileDrawerOpen]);

  const allTabs = useMemo(
    () => (rawSnapshot ? flattenTabTree(rootNodes) : []),
    [rawSnapshot, rootNodes]
  );

  const totalTabs = allTabs.length;
  const panelCount = rawSnapshot?.panels ? Object.keys(rawSnapshot.panels).length : 0;
  const domainCount = useMemo(() => {
    const domains = new Set<string>();
    for (const t of allTabs) {
      const domain = extractDomain(t.url);
      if (domain) domains.add(domain);
    }
    return domains.size;
  }, [allTabs]);
  const composition = useMemo(
    () => computeSnapshotComposition(allTabs, duplicateUrls),
    [allTabs, duplicateUrls]
  );
  const duplicateCount = composition.duplicateTabCount;

  // The ledger and board styles carry their own panel navigation, so the sidebar list steps aside.
  const isSidebarPanelMode =
    (uiSettings?.workbenchStyle || "classic") === "classic" &&
    (uiSettings?.workbenchPanelLayout || "sidebar") === "sidebar" &&
    activePage === "workbench";
  const isSidebarChatHistoryMode =
    (uiSettings?.aiChatHistoryLayout || "sidebar") === "sidebar" && activePage === "ai";

  const panelEntries = useMemo(() => {
    if (!isSidebarPanelMode || !rawSnapshot?.panels) return [];
    const counts = new Map<string, number>();
    for (const t of allTabs) {
      const pId = t.panelId || "main";
      counts.set(pId, (counts.get(pId) || 0) + 1);
    }

    const list = Object.values(rawSnapshot.panels).map((p: any) => ({
      id: p.id,
      name: p.name || p.id,
      count: counts.get(p.id) || 0,
    }));

    return uiSettings?.hideEmptyPanels
      ? list.filter((p) => p.count > 0)
      : list;
  }, [isSidebarPanelMode, rawSnapshot?.panels, allTabs, uiSettings?.hideEmptyPanels]);

  const handleSelectSidebarPanel = (panelId: string | null) => {
    setActivePanelId(panelId);
    if (activePage !== "workbench") {
      setActivePage("workbench");
    }
  };

  const navItems: { page: AppPage; label: string; icon: React.ReactNode }[] = [
    { page: "workbench", label: "工作台", icon: <Layers size={17} /> },
    { page: "process", label: "处理中心", icon: <Sparkles size={17} /> },
    { page: "rules", label: "规则管理", icon: <SlidersHorizontal size={17} /> },
    { page: "ai", label: "AI 架构师", icon: <Bot size={17} /> },
    { page: "settings", label: "系统设置", icon: <Settings size={17} /> },
  ];

  const effectiveCompact = !isMobile && isCompact;

  useLayoutEffect(() => {
    const updateIndicator = () => {
      const btn = navBtnRefs.current[activePage];
      if (!btn) return;
      setNavIndicator({
        top: btn.offsetTop,
        height: btn.offsetHeight,
        ready: true,
      });
    };
    updateIndicator();

    const groupEl = navGroupRef.current;
    if (!groupEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateIndicator);
    observer.observe(groupEl);
    return () => observer.disconnect();
  }, [activePage, effectiveCompact, isMobile, mobileDrawerOpen]);

  const hasActiveSublist = !effectiveCompact && !isMobile && (isSidebarPanelMode || isSidebarChatHistoryMode);

  const sidebarElement = (
      <aside
        ref={drawerPanelRef}
        role={isMobile ? "dialog" : undefined}
        aria-modal={isMobile ? true : undefined}
        aria-label={isMobile ? "导航" : undefined}
        tabIndex={isMobile ? -1 : undefined}
        className={isMobile ? "sr-drawer-panel" : undefined}
        style={{
          width: effectiveCompact ? "64px" : isMobile ? "224px" : "210px",
          transition: "width 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
          backgroundColor: "var(--bg-surface)",
          borderRight: "1px solid var(--border-subtle)",
          display: "flex",
          flexDirection: "column",
          flexShrink: 0,
          overflowY: "auto",
          userSelect: "none",
          ...(isMobile
            ? {
                position: "fixed",
                top: 0,
                bottom: 0,
                left: 0,
                zIndex: 100,
                boxShadow: "8px 0 28px rgba(0, 0, 0, 0.28)",
              }
            : {
                position: "relative",
                zIndex: 40,
              }),
        }}
      >

        {/* Nav Items */}
        <nav
          style={{
            padding: "0.75rem 0.5rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.35rem",
            flex: 1,
            minHeight: 0,
            overflowX: "hidden",
            overflowY: hasActiveSublist ? "hidden" : "auto",
          }}
        >
          <div ref={navGroupRef} className="sr-nav-group">
            <span
              aria-hidden="true"
              className="sr-nav-indicator"
              style={{
                transform: `translateY(${navIndicator.top}px)`,
                height: navIndicator.height,
                opacity: navIndicator.ready ? 1 : 0,
              }}
            />
            {navItems.map((item) => {
              const isActive = activePage === item.page;
              return (
                <Button
                  key={item.page}
                  ref={(el) => {
                    navBtnRefs.current[item.page] = el;
                  }}
                  variant="ghost"
                  className="sr-nav-btn"
                  data-active={isActive ? "true" : "false"}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => {
                    setActivePage(item.page);
                    if (isMobile) setMobileDrawerOpen(false);
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: effectiveCompact ? "center" : "flex-start",
                    gap: "0.65rem",
                    padding: effectiveCompact ? "0.55rem 0" : "0.5rem 0.75rem",
                    fontSize: "0.825rem",
                    fontWeight: isActive ? 600 : 500,
                    width: "100%",
                    color: isActive ? "var(--accent-fg, #ffffff)" : "var(--text-muted)",
                    flexShrink: 0,
                  }}
                  title={effectiveCompact ? item.label : undefined}
                >
                  <div
                    className="sr-nav-icon"
                    style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "18px" }}
                  >
                    {item.icon}
                  </div>
                  {!effectiveCompact && <span>{item.label}</span>}
                </Button>
              );
            })}
          </div>

          {/* Inserted Panel List below System Settings (when workbenchPanelLayout === "sidebar") */}
          {isSidebarPanelMode && !effectiveCompact && !isMobile && (
            <>
              <div
                style={{
                  marginTop: "0.35rem",
                  paddingTop: "0.5rem",
                  borderTop: "1px solid var(--border-subtle)",
                  paddingLeft: isCompact ? 0 : "0.75rem",
                  paddingRight: isCompact ? 0 : "0.5rem",
                  paddingBottom: "0.15rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: isCompact ? "center" : "flex-start",
                  gap: "0.65rem",
                  color: "var(--text-muted)",
                  fontSize: "0.825rem",
                  fontWeight: 600,
                  flexShrink: 0,
                }}
                title={isCompact ? "面板" : undefined}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "18px" }}>
                  <LayoutList size={17} />
                </div>
                {!isCompact && <span>面板</span>}
              </div>

              {!isCompact && (
                <div
                  className="sr-sidebar-sublist-in"
                  style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: "auto",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.2rem",
                    padding: "0.15rem 0.25rem 0.15rem 0.1rem",
                  }}
                >
                  {!rawSnapshot || panelEntries.length === 0 ? (
                    <EmptyState
                      title="暂无已加载面板"
                      minHeight="72px"
                      style={{ padding: "0.65rem 0.5rem" }}
                    />
                  ) : (
                    <>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="sr-sidebar-subitem"
                        data-active={panelFilter === null ? "true" : "false"}
                        aria-current={panelFilter === null ? "true" : undefined}
                        aria-pressed={panelFilter === null}
                        onClick={() => handleSelectSidebarPanel(null)}
                        style={{ minHeight: 30, padding: "0.38rem 0.55rem", width: "100%", justifyContent: "space-between", textAlign: "left" }}
                      >
                        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          全部标签
                        </span>
                        <span style={{ fontSize: "0.7rem", color: panelFilter === null ? "var(--accent-text)" : "var(--text-muted)", flexShrink: 0 }}>
                          {allTabs.length}
                        </span>
                      </Button>

                      {panelEntries.map((panel) => {
                        const isActive = panelFilter === panel.id;
                        return (
                          <Button
                            key={panel.id}
                            variant="ghost"
                            size="xs"
                            className="sr-sidebar-subitem"
                            data-active={isActive ? "true" : "false"}
                            aria-current={isActive ? "true" : undefined}
                            aria-pressed={isActive}
                            onClick={() => handleSelectSidebarPanel(panel.id)}
                            title={`${panel.name} (${panel.count})`}
                            style={{ minHeight: 30, padding: "0.38rem 0.55rem", width: "100%", justifyContent: "space-between", textAlign: "left" }}
                          >
                            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {panel.name}
                            </span>
                            <span style={{ fontSize: "0.7rem", color: isActive ? "var(--accent-text)" : "var(--text-muted)", flexShrink: 0 }}>
                              {panel.count}
                            </span>
                          </Button>
                        );
                      })}
                    </>
                  )}
                </div>
              )}
            </>
          )}

          {/* Inserted AI Chat History below System Settings (when aiChatHistoryLayout === "sidebar" on AI page) */}
          {isSidebarChatHistoryMode && !effectiveCompact && !isMobile && (
            <>
              <div
                style={{
                  marginTop: "0.35rem",
                  paddingTop: "0.5rem",
                  borderTop: "1px solid var(--border-subtle)",
                  paddingLeft: isCompact ? 0 : "0.75rem",
                  paddingRight: isCompact ? 0 : "0.5rem",
                  paddingBottom: "0.15rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: isCompact ? "center" : "flex-start",
                  gap: "0.65rem",
                  color: "var(--text-muted)",
                  fontSize: "0.825rem",
                  fontWeight: 600,
                  flexShrink: 0,
                }}
                title={isCompact ? "对话历史" : undefined}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "18px" }}>
                  <History size={17} />
                </div>
                {!isCompact && <span>对话历史</span>}
              </div>

              {!isCompact && (
                <div
                  className="sr-sidebar-sublist-in"
                  style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: "auto",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.2rem",
                    padding: "0.15rem 0.25rem 0.15rem 0.1rem",
                  }}
                >
                  {!aiChatSessions || aiChatSessions.length === 0 ? (
                    <EmptyState
                      title="暂无历史对话"
                      minHeight="72px"
                      style={{ padding: "0.65rem 0.5rem" }}
                    />
                  ) : (
                    aiChatSessions.map((session) => {
                      const isActive = session.id === activeChatSessionId;
                      const isSessionGenerating = Boolean(generatingAiSessions[session.id]);
                      const isEditing = editingSessionId === session.id;
                      return (
                        <div
                          key={session.id}
                          className="sr-sidebar-subitem sr-session-row"
                          data-session-row={session.id}
                          data-active={isActive ? "true" : "false"}
                          data-editing={isEditing ? "true" : "false"}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "0.15rem",
                            width: "100%",
                            minHeight: 30,
                            padding: "0.15rem 0.35rem 0.15rem 0.45rem",
                            borderRadius: "0.5rem",
                          }}
                        >
                          {isEditing ? (
                            <>
                              <Input
                                type="text"
                                autoFocus
                                value={editingTitleValue}
                                onChange={(e) => setEditingTitleValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (shouldSubmitOnEnter(e)) {
                                    renameAiChatSession(session.id, editingTitleValue);
                                    setEditingSessionId(null);
                                  } else if (e.key === "Escape") {
                                    setEditingSessionId(null);
                                  }
                                }}
                                aria-label="对话名称"
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  padding: "2px 6px",
                                  borderRadius: "4px",
                                  border: "1px solid var(--accent-border)",
                                  backgroundColor: "var(--bg-card)",
                                  fontSize: "0.74rem",
                                }}
                              />
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => {
                                  renameAiChatSession(session.id, editingTitleValue);
                                  setEditingSessionId(null);
                                }}
                                title="保存名称"
                                aria-label="保存名称"
                                style={{ padding: "2px", minHeight: "auto", color: "var(--success)" }}
                              >
                                <Check size={12} aria-hidden="true" />
                              </Button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="sr-sidebar-subitem"
                                data-active={isActive ? "true" : "false"}
                                aria-current={isActive ? "true" : undefined}
                                aria-pressed={isActive}
                                aria-label={session.title}
                                onClick={() => selectAiChatSession(session.id)}
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  minHeight: 26,
                                  padding: "0.2rem 0.15rem",
                                  border: "none",
                                  background: "transparent",
                                  textAlign: "left",
                                  cursor: "pointer",
                                  color: "inherit",
                                  font: "inherit",
                                  display: "flex",
                                  alignItems: "center",
                                  borderRadius: "0.35rem",
                                }}
                              >
                                <span
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "0.3rem",
                                  }}
                                  title={session.title}
                                >
                                  {isSessionGenerating && (
                                    <Loader2
                                      size={11}
                                      className="animate-spin"
                                      style={{ color: "var(--accent)", flexShrink: 0 }}
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span
                                    style={{
                                      flex: 1,
                                      minWidth: 0,
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                      fontWeight: isActive ? 600 : 400,
                                    }}
                                  >
                                    {session.title}
                                  </span>
                                </span>
                              </button>
                              <div className="sr-session-actions">
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => {
                                    setEditingSessionId(session.id);
                                    setEditingTitleValue(session.title);
                                  }}
                                  title="编辑名称"
                                  aria-label="编辑名称"
                                  style={{ padding: "2px", minHeight: "auto", color: "var(--text-muted)" }}
                                >
                                  <Edit3 size={11} aria-hidden="true" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => {
                                    void confirmAndDeleteAiChatSession(session.id, isSessionGenerating);
                                  }}
                                  title={isSessionGenerating ? "停止生成并删除对话" : "删除对话"}
                                  aria-label={isSessionGenerating ? "停止生成并删除对话" : "删除对话"}
                                  style={{ padding: "2px", minHeight: "auto", color: "var(--text-muted)" }}
                                >
                                  <Trash2 size={11} aria-hidden="true" />
                                </Button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </>
          )}
        </nav>

        {/* Sidebar Footer: Option A Card + Bottom Collapse Control + File Pill */}
        {!effectiveCompact ? (
          <div
            style={{
              padding: "0.55rem 0.65rem 0.7rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.45rem",
              flexShrink: 0,
            }}
          >
            {/* 1. Option A Hero + Segmented Composition Overview Card */}
            {!uiSettings?.hideSidebarOverviewCard && (
              <button
                type="button"
                onClick={() => {
                  if (isMobile) setMobileDrawerOpen(false);
                  setIsOverviewHopupOpen(true);
                }}
                onMouseEnter={() => setOverviewHovered(true)}
                onMouseLeave={() => setOverviewHovered(false)}
                title={
                  rawSnapshot
                    ? `点击查看快照多维分析 (已成组 ${composition.groupedCount} · 散落 ${composition.looseCount} · 重复 ${composition.duplicateTabCount} · 豁免 ${composition.exemptCount})`
                    : "点击查看快照多维分析"
                }
                style={{
                  width: "100%",
                  padding: "0.65rem 0.72rem",
                  borderRadius: "0.8rem",
                  border: rawSnapshot
                    ? `1px solid ${overviewHovered ? "var(--accent-border)" : "var(--border-subtle)"}`
                    : `1px dashed ${overviewHovered ? "var(--accent-border)" : "var(--border-card)"}`,
                  backgroundColor: overviewHovered ? "var(--bg-card)" : "var(--bg-subtle)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "stretch",
                  gap: "0.38rem",
                  textAlign: "left",
                  cursor: "pointer",
                  transition: "border-color 0.15s ease, background-color 0.15s ease",
                }}
              >
                {rawSnapshot ? (
                  <>
                    {/* Row 1: Hero Total + Analyze Prompt */}
                    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "0.35rem" }}>
                      <div style={{ display: "flex", alignItems: "baseline", gap: "0.26rem", minWidth: 0 }}>
                        <span
                          style={{
                            fontSize: "1.12rem",
                            fontWeight: 700,
                            color: "var(--text-main)",
                            lineHeight: 1.1,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {totalTabs}
                        </span>
                        <span style={{ fontSize: "0.7rem", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                          标签
                        </span>
                      </div>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "1px",
                          fontSize: "0.68rem",
                          fontWeight: 500,
                          color: overviewHovered ? "var(--accent)" : "var(--text-muted)",
                          whiteSpace: "nowrap",
                          transition: "color 0.15s ease",
                        }}
                      >
                        <ChevronRight size={12} />
                      </span>
                    </div>

                    {/* Row 2: Secondary Scale Summary */}
                    <div
                      style={{
                        fontSize: "0.67rem",
                        color: "var(--text-muted)",
                        lineHeight: 1.2,
                        fontVariantNumeric: "tabular-nums",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {panelCount} 面板 · {domainCount} 域名
                    </div>

                    {/* Row 3: 4px Segmented Structure Bar */}
                    <div
                      style={{
                        width: "100%",
                        height: "4px",
                        borderRadius: "9999px",
                        backgroundColor: "var(--border-subtle)",
                        overflow: "hidden",
                        display: "flex",
                        gap: "1px",
                        marginTop: "0.06rem",
                      }}
                    >
                      {[
                        { key: "grouped", count: composition.groupedCount, color: "var(--accent-solid)" },
                        { key: "loose", count: composition.looseCount, color: "var(--border-card)" },
                        { key: "duplicate", count: composition.duplicateTabCount, color: "var(--accent-secondary)" },
                        { key: "exempt", count: composition.exemptCount, color: "var(--success)" },
                      ]
                        .filter((seg) => seg.count > 0)
                        .map((seg) => (
                          <div
                            key={seg.key}
                            style={{
                              flexGrow: seg.count,
                              flexBasis: 0,
                              height: "100%",
                              backgroundColor: seg.color,
                              transition: "flex-grow 320ms cubic-bezier(0.22, 1, 0.36, 1), background-color 200ms ease",
                            }}
                          />
                        ))}
                    </div>

                    {/* Row 4: Grouped vs Duplicate Focus Pair */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.35rem",
                        fontSize: "0.67rem",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      <span style={{ color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                        已组 {composition.groupedCount}
                      </span>
                      <span
                        style={{
                          fontWeight: 500,
                          color: duplicateCount > 0 ? "var(--accent-secondary)" : "var(--success)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {duplicateCount > 0 ? `重复 ${duplicateCount}` : "无重复"}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.35rem" }}>
                      <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--text-main)" }}>
                        快照分析
                      </span>
                      <ChevronRight
                        size={13}
                        style={{ color: overviewHovered ? "var(--accent)" : "var(--text-muted)" }}
                      />
                    </div>
                    <div style={{ fontSize: "0.67rem", color: "var(--text-muted)" }}>
                      暂无快照 · 点击查看详情
                    </div>
                    <div
                      style={{
                        width: "100%",
                        height: "4px",
                        borderRadius: "9999px",
                        backgroundColor: "var(--border-subtle)",
                      }}
                    />
                  </>
                )}
              </button>
            )}

            {/* 2. Bottom Row: Circular Collapse Button + Snapshot File Selector Pill */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.45rem",
                paddingTop: "0.08rem",
                minWidth: 0,
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setCollapseHovered(false);
                  if (isMobile) {
                    setMobileDrawerOpen(false);
                  } else {
                    setIsCompact(true);
                  }
                }}
                onMouseEnter={() => setCollapseHovered(true)}
                onMouseLeave={() => setCollapseHovered(false)}
                style={{
                  width: "30px",
                  height: "30px",
                  minWidth: "30px",
                  padding: 0,
                  borderRadius: "50%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--text-main)",
                  border: `1px solid ${collapseHovered ? "var(--accent-border)" : "var(--border-subtle)"}`,
                  backgroundColor: collapseHovered ? "var(--bg-card)" : "var(--bg-subtle)",
                  flexShrink: 0,
                  cursor: "pointer",
                  transition: "border-color 0.15s ease, background-color 0.15s ease",
                }}
                title={isMobile ? "关闭导航抽屉" : "收起导航栏"}
              >
                <ArrowLeft size={14} />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isMobile) setMobileDrawerOpen(false);
                  setSnapshotFileModalOpen(true);
                }}
                onMouseEnter={() => setSelectorHovered(true)}
                onMouseLeave={() => setSelectorHovered(false)}
                title={rawSnapshot ? `管理或切换快照 (${fileName || "未命名快照"})` : "导入或粘贴快照"}
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: "0.42rem 0.6rem",
                  borderRadius: "0.7rem",
                  border: `1px solid ${selectorHovered ? "var(--accent-border)" : "var(--border-subtle)"}`,
                  backgroundColor: selectorHovered ? "var(--bg-card)" : "var(--bg-subtle)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.4rem",
                  cursor: "pointer",
                  transition: "border-color 0.15s ease, background-color 0.15s ease",
                }}
              >
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: "0.75rem",
                    fontWeight: 500,
                    color: rawSnapshot ? "var(--text-main)" : "var(--text-muted)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    textAlign: "left",
                  }}
                >
                  {rawSnapshot ? fileName || "已加载快照" : "导入 / 切换快照"}
                </span>
                <ChevronsUpDown size={13} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
              </button>
            </div>
          </div>
        ) : (
          <div
            style={{
              padding: "0.5rem 0.4rem 0.75rem",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "0.5rem",
              flexShrink: 0,
            }}
          >
            <Button
              variant="outline"
              size="xs"
              onClick={() => setSnapshotFileModalOpen(true)}
              style={{
                position: "relative",
                width: "34px",
                height: "34px",
                minWidth: "34px",
                padding: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-subtle)",
                borderRadius: "0.6rem",
                color: rawSnapshot ? "var(--accent)" : "var(--text-muted)",
              }}
              title={rawSnapshot ? `快照文件与数据中心 (${fileName || "已加载快照"})` : "快照文件与数据中心"}
            >
              {rawSnapshot && (
                <span
                  style={{
                    position: "absolute",
                    top: "4px",
                    right: "4px",
                    width: "5px",
                    height: "5px",
                    borderRadius: "50%",
                    backgroundColor: duplicateCount > 0 ? "var(--accent-secondary)" : "var(--success)",
                  }}
                />
              )}
              <FileText size={15} />
            </Button>

            <button
              type="button"
              onClick={() => {
                setCollapseHovered(false);
                setIsCompact(false);
              }}
              onMouseEnter={() => setCollapseHovered(true)}
              onMouseLeave={() => setCollapseHovered(false)}
              style={{
                width: "30px",
                height: "30px",
                minWidth: "30px",
                padding: 0,
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--text-main)",
                border: `1px solid ${collapseHovered ? "var(--accent-border)" : "var(--border-subtle)"}`,
                backgroundColor: collapseHovered ? "var(--bg-card)" : "var(--bg-subtle)",
                cursor: "pointer",
                transition: "border-color 0.15s ease, background-color 0.15s ease",
              }}
              title="展开导航栏"
            >
              <ArrowRight size={14} />
            </button>
          </div>
        )}
      </aside>
  );

  return (
    <>
      {isMobile ? (
        mobileDrawerOpen && (
          <>
            <div
              className="sr-drawer-backdrop"
              aria-hidden="true"
              onClick={() => setMobileDrawerOpen(false)}
              style={{
                position: "fixed",
                inset: 0,
                backgroundColor: "rgba(0, 0, 0, 0.45)",
                backdropFilter: "blur(2px)",
                zIndex: 95,
              }}
            />
            {sidebarElement}
          </>
        )
      ) : (
        sidebarElement
      )}

      <SnapshotFileHopupModal
        isOpen={snapshotFileModalOpen}
        onClose={() => setSnapshotFileModalOpen(false)}
      />
    </>
  );
}
