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
import { cn } from "@/lib/utils";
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
      className="shrink-0 p-[0.35rem] text-foreground"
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
        className={cn(
          "flex shrink-0 select-none flex-col overflow-y-auto border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-[width] duration-200 ease-[cubic-bezier(0.4,0,0.2,1)]",
          effectiveCompact ? "w-16" : isMobile ? "w-56" : "w-[210px]",
          isMobile
            ? "sr-drawer-panel fixed inset-y-0 left-0 z-[100] shadow-[8px_0_28px_rgba(0,0,0,0.28)]"
            : "relative z-40"
        )}
      >

        {/* Nav Items */}
        <nav
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-[0.35rem] overflow-x-hidden px-2 py-3",
            hasActiveSublist ? "overflow-y-hidden" : "overflow-y-auto"
          )}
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
                  className={cn(
                    "sr-nav-btn flex w-full shrink-0 items-center gap-[0.65rem] text-[0.825rem]",
                    effectiveCompact ? "justify-center px-0 py-[0.55rem]" : "justify-start px-3 py-2",
                    isActive ? "font-semibold text-primary-foreground" : "font-medium text-muted-foreground"
                  )}
                  data-active={isActive ? "true" : "false"}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => {
                    setActivePage(item.page);
                    if (isMobile) setMobileDrawerOpen(false);
                  }}
                  title={effectiveCompact ? item.label : undefined}
                >
                  <div className="sr-nav-icon flex w-[18px] items-center justify-center">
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
                className={cn(
                  "mt-[0.35rem] flex shrink-0 items-center gap-[0.65rem] border-t border-[var(--border-subtle)] pb-[0.15rem] pt-2 text-[0.825rem] font-semibold text-muted-foreground",
                  isCompact ? "justify-center px-0" : "justify-start pl-3 pr-2"
                )}
                title={isCompact ? "面板" : undefined}
              >
                <div className="flex w-[18px] items-center justify-center">
                  <LayoutList size={17} />
                </div>
                {!isCompact && <span>面板</span>}
              </div>

              {!isCompact && (
                <div className="sr-sidebar-sublist-in flex min-h-0 flex-1 flex-col gap-[0.2rem] overflow-y-auto py-[0.15rem] pl-[0.1rem] pr-1">
                  {!rawSnapshot || panelEntries.length === 0 ? (
                    <EmptyState
                      title="暂无已加载面板"
                      minHeight="72px"
                      className="px-2 py-[0.65rem]"
                    />
                  ) : (
                    <>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="sr-sidebar-subitem min-h-[30px] w-full justify-between px-[0.55rem] py-[0.38rem] text-left"
                        data-active={panelFilter === null ? "true" : "false"}
                        aria-current={panelFilter === null ? "true" : undefined}
                        aria-pressed={panelFilter === null}
                        onClick={() => handleSelectSidebarPanel(null)}
                      >
                        <span className="min-w-0 flex-1 truncate">
                          全部标签
                        </span>
                        <span
                          className={cn(
                            "shrink-0 text-[0.7rem]",
                            panelFilter === null ? "text-accent-foreground" : "text-muted-foreground"
                          )}
                        >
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
                            className="sr-sidebar-subitem min-h-[30px] w-full justify-between px-[0.55rem] py-[0.38rem] text-left"
                            data-active={isActive ? "true" : "false"}
                            aria-current={isActive ? "true" : undefined}
                            aria-pressed={isActive}
                            onClick={() => handleSelectSidebarPanel(panel.id)}
                            title={`${panel.name} (${panel.count})`}
                          >
                            <span className="min-w-0 flex-1 truncate">
                              {panel.name}
                            </span>
                            <span
                              className={cn(
                                "shrink-0 text-[0.7rem]",
                                isActive ? "text-accent-foreground" : "text-muted-foreground"
                              )}
                            >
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
                className={cn(
                  "mt-[0.35rem] flex shrink-0 items-center gap-[0.65rem] border-t border-[var(--border-subtle)] pb-[0.15rem] pt-2 text-[0.825rem] font-semibold text-muted-foreground",
                  isCompact ? "justify-center px-0" : "justify-start pl-3 pr-2"
                )}
                title={isCompact ? "对话历史" : undefined}
              >
                <div className="flex w-[18px] items-center justify-center">
                  <History size={17} />
                </div>
                {!isCompact && <span>对话历史</span>}
              </div>

              {!isCompact && (
                <div className="sr-sidebar-sublist-in flex min-h-0 flex-1 flex-col gap-[0.2rem] overflow-y-auto py-[0.15rem] pl-[0.1rem] pr-1">
                  {!aiChatSessions || aiChatSessions.length === 0 ? (
                    <EmptyState
                      title="暂无历史对话"
                      minHeight="72px"
                      className="px-2 py-[0.65rem]"
                    />
                  ) : (
                    aiChatSessions.map((session) => {
                      const isActive = session.id === activeChatSessionId;
                      const isSessionGenerating = Boolean(generatingAiSessions[session.id]);
                      const isEditing = editingSessionId === session.id;
                      return (
                        <div
                          key={session.id}
                          className="sr-sidebar-subitem sr-session-row flex min-h-[30px] w-full items-center gap-[0.15rem] rounded-lg py-[0.15rem] pl-[0.45rem] pr-[0.35rem]"
                          data-session-row={session.id}
                          data-active={isActive ? "true" : "false"}
                          data-editing={isEditing ? "true" : "false"}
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
                                className="min-w-0 flex-1 rounded-[4px] border border-[var(--accent-border)] bg-card px-1.5 py-0.5 text-[0.74rem]"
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
                                className="min-h-0 p-0.5 text-[var(--success)]"
                              >
                                <Check size={12} aria-hidden="true" />
                              </Button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="sr-sidebar-subitem flex min-h-[26px] min-w-0 flex-1 cursor-pointer items-center rounded-[0.35rem] border-0 bg-transparent px-[0.15rem] py-[0.2rem] text-left font-[inherit] text-inherit"
                                data-active={isActive ? "true" : "false"}
                                aria-current={isActive ? "true" : undefined}
                                aria-pressed={isActive}
                                aria-label={session.title}
                                onClick={() => selectAiChatSession(session.id)}
                              >
                                <span
                                  className="flex min-w-0 flex-1 items-center gap-[0.3rem]"
                                  title={session.title}
                                >
                                  {isSessionGenerating && (
                                    <Loader2
                                      size={11}
                                      className="shrink-0 animate-spin text-[var(--accent)]"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span
                                    className={cn(
                                      "min-w-0 flex-1 truncate",
                                      isActive ? "font-semibold" : "font-normal"
                                    )}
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
                                  className="min-h-0 p-0.5 text-muted-foreground"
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
                                  className="min-h-0 p-0.5 text-muted-foreground"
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
          <div className="flex shrink-0 flex-col gap-[0.45rem] px-[0.65rem] pb-[0.7rem] pt-[0.55rem]">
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
                className={cn(
                  "flex w-full cursor-pointer flex-col items-stretch gap-[0.38rem] rounded-[0.8rem] border px-[0.72rem] py-[0.65rem] text-left transition-colors duration-150",
                  rawSnapshot ? "border-solid" : "border-dashed",
                  overviewHovered
                    ? "border-[var(--accent-border)] bg-card"
                    : rawSnapshot
                      ? "border-[var(--border-subtle)] bg-secondary"
                      : "border-border bg-secondary"
                )}
              >
                {rawSnapshot ? (
                  <>
                    {/* Row 1: Hero Total + Analyze Prompt */}
                    <div className="flex items-baseline justify-between gap-[0.35rem]">
                      <div className="flex min-w-0 items-baseline gap-[0.26rem]">
                        <span className="text-[1.12rem] font-bold leading-[1.1] tabular-nums text-foreground">
                          {totalTabs}
                        </span>
                        <span className="whitespace-nowrap text-[0.7rem] text-muted-foreground">
                          标签
                        </span>
                      </div>
                      <span
                        className={cn(
                          "inline-flex items-center gap-px whitespace-nowrap text-[0.68rem] font-medium transition-colors duration-150",
                          overviewHovered ? "text-[var(--accent)]" : "text-muted-foreground"
                        )}
                      >
                        <ChevronRight size={12} />
                      </span>
                    </div>

                    {/* Row 2: Secondary Scale Summary */}
                    <div className="truncate text-[0.67rem] leading-[1.2] tabular-nums text-muted-foreground">
                      {panelCount} 面板 · {domainCount} 域名
                    </div>

                    {/* Row 3: 4px Segmented Structure Bar */}
                    <div className="mt-[0.06rem] flex h-1 w-full gap-px overflow-hidden rounded-full bg-[var(--border-subtle)]">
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
                            className="h-full basis-0 transition-[flex-grow,background-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                            style={{
                              flexGrow: seg.count,
                              backgroundColor: seg.color,
                            }}
                          />
                        ))}
                    </div>

                    {/* Row 4: Grouped vs Duplicate Focus Pair */}
                    <div className="flex items-center justify-between gap-[0.35rem] text-[0.67rem] tabular-nums">
                      <span className="whitespace-nowrap text-muted-foreground">
                        已组 {composition.groupedCount}
                      </span>
                      <span
                        className={cn(
                          "whitespace-nowrap font-medium",
                          duplicateCount > 0 ? "text-[var(--accent-secondary)]" : "text-[var(--success)]"
                        )}
                      >
                        {duplicateCount > 0 ? `重复 ${duplicateCount}` : "无重复"}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-[0.35rem]">
                      <span className="text-[0.75rem] font-semibold text-foreground">
                        快照分析
                      </span>
                      <ChevronRight
                        size={13}
                        className={overviewHovered ? "text-[var(--accent)]" : "text-muted-foreground"}
                      />
                    </div>
                    <div className="text-[0.67rem] text-muted-foreground">
                      暂无快照 · 点击查看详情
                    </div>
                    <div className="h-1 w-full rounded-full bg-[var(--border-subtle)]" />
                  </>
                )}
              </button>
            )}

            {/* 2. Bottom Row: Circular Collapse Button + Snapshot File Selector Pill */}
            <div className="flex min-w-0 items-center gap-[0.45rem] pt-[0.08rem]">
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
                className={cn(
                  "flex size-[30px] min-w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-full border p-0 text-foreground transition-colors duration-150",
                  collapseHovered
                    ? "border-[var(--accent-border)] bg-card"
                    : "border-[var(--border-subtle)] bg-secondary"
                )}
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
                className={cn(
                  "flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-[0.4rem] rounded-[0.7rem] border px-[0.6rem] py-[0.42rem] transition-colors duration-150",
                  selectorHovered
                    ? "border-[var(--accent-border)] bg-card"
                    : "border-[var(--border-subtle)] bg-secondary"
                )}
              >
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-left text-[0.75rem] font-medium",
                    rawSnapshot ? "text-foreground" : "text-muted-foreground"
                  )}
                >
                  {rawSnapshot ? fileName || "已加载快照" : "导入 / 切换快照"}
                </span>
                <ChevronsUpDown size={13} className="shrink-0 text-muted-foreground" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex shrink-0 flex-col items-center gap-2 px-[0.4rem] pb-3 pt-2">
            <Button
              variant="outline"
              size="xs"
              onClick={() => setSnapshotFileModalOpen(true)}
              className={cn(
                "relative flex size-[34px] min-w-[34px] items-center justify-center rounded-[0.6rem] border-[var(--border-subtle)] bg-secondary p-0",
                rawSnapshot ? "text-[var(--accent)]" : "text-muted-foreground"
              )}
              title={rawSnapshot ? `快照文件与数据中心 (${fileName || "已加载快照"})` : "快照文件与数据中心"}
            >
              {rawSnapshot && (
                <span
                  className={cn(
                    "absolute right-1 top-1 size-[5px] rounded-full",
                    duplicateCount > 0 ? "bg-[var(--accent-secondary)]" : "bg-[var(--success)]"
                  )}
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
              className={cn(
                "flex size-[30px] min-w-[30px] cursor-pointer items-center justify-center rounded-full border p-0 text-foreground transition-colors duration-150",
                collapseHovered
                  ? "border-[var(--accent-border)] bg-card"
                  : "border-[var(--border-subtle)] bg-secondary"
              )}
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
              className="sr-drawer-backdrop fixed inset-0 z-[95] bg-black/45 backdrop-blur-[2px]"
              aria-hidden="true"
              onClick={() => setMobileDrawerOpen(false)}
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
