"use client";

import React, { useState, useEffect, useRef } from "react";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { WorkbenchView } from "@/components/editor/WorkbenchView";
import { ProcessPage } from "@/components/process/ProcessPage";
import { RulesPage } from "@/components/rules/RulesPage";
import { AIPage } from "@/components/ai/AIPage";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { AIDiffModal } from "@/components/ai/AIDiffModal";
import { AIMergeReportModal } from "@/components/ai/AIMergeReportModal";
import { OverviewHopup } from "@/components/layout/OverviewHopup";
import { FeedbackHost } from "@/components/ui/FeedbackHost";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { Button } from "@/components/ui/button";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore, type AppPage } from "@/store/useConfigStore";
import { isLightTheme, normalizeAppTheme, resolveThemeAccent, getContrastFg } from "@/constants/themes";
import { resolveDialogStyleMode } from "@/constants/dialogLayout";
import { Loader2 } from "lucide-react";

export default function WorkbenchPage() {
  const {
    rawSnapshot,
    initialSnapshot,
    undoStack,
    loadSnapshot,
    isAIDiffModalOpen,
    setIsAIDiffModalOpen,
    activeMergeReport,
    setActiveMergeReport,
    isOverviewHopupOpen,
    setIsOverviewHopupOpen,
  } = useSnapshotStore();
  const {
    activePage,
    theme,
    catppuccinAccent,
    parkAccent,
    parkCustomAccent,
    nordFrostAccent,
    nordAuroraAccent,
    uiSettings,
  } = useConfigStore();

  const [isDragOver, setIsDragOver] = useState(false);
  const [workbenchMounted, setWorkbenchMounted] = useState(activePage === "workbench");
  const PAGE_ORDER: Record<AppPage, number> = {
    workbench: 0,
    process: 1,
    rules: 2,
    ai: 3,
    settings: 4,
  };
  const prevPageRef = useRef<AppPage>(activePage);
  const navDirectionRef = useRef<"down" | "up">("down");
  if (prevPageRef.current !== activePage) {
    navDirectionRef.current = PAGE_ORDER[activePage] >= PAGE_ORDER[prevPageRef.current] ? "down" : "up";
    prevPageRef.current = activePage;
  }

  useEffect(() => {
    if (activePage === "workbench" && !workbenchMounted) {
      setWorkbenchMounted(true);
    }
  }, [activePage, workbenchMounted]);

  // Sync theme with HTML document element
  useEffect(() => {
    const activeTheme = normalizeAppTheme(theme);
    const root = document.documentElement;
    const accent = resolveThemeAccent(activeTheme, {
      catppuccinAccent,
      parkAccent,
      nordFrostAccent,
      nordAuroraAccent,
    });
    root.setAttribute("data-theme", activeTheme);
    root.setAttribute("data-accent", accent.id);
    root.setAttribute("data-accent-scope", accent.scope);
    root.setAttribute("data-dialog-style", resolveDialogStyleMode(uiSettings?.dialogStyleMode));
    root.setAttribute("data-dialog-backdrop", uiSettings?.dialogBackdropMode || "blur");
    root.setAttribute("data-motion-mode", uiSettings?.motionMode || "standard");
    if (activeTheme.startsWith("nord-")) {
      root.setAttribute("data-nord-frost", nordFrostAccent || "default");
      root.setAttribute("data-nord-aurora", nordAuroraAccent || "none");
    } else {
      root.removeAttribute("data-nord-frost");
      root.removeAttribute("data-nord-aurora");
    }
    if (accent.id === "custom") {
      root.style.setProperty("--theme-accent", parkCustomAccent);
      root.style.setProperty("--theme-accent-fg", getContrastFg(parkCustomAccent));
    } else {
      root.style.removeProperty("--theme-accent");
      root.style.removeProperty("--theme-accent-fg");
    }
    const isLight = isLightTheme(activeTheme);
    if (isLight) {
      root.classList.remove("dark");
      root.classList.add("light");
    } else {
      root.classList.remove("light");
      root.classList.add("dark");
    }
  }, [theme, catppuccinAccent, parkAccent, parkCustomAccent, nordFrostAccent, nordAuroraAccent, uiSettings?.dialogStyleMode, uiSettings?.dialogBackdropMode, uiSettings?.motionMode]);

  const isFileDrag = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types || []).includes("Files");

  const handleDragOver = (e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    setIsDragOver(false);
    if (isAIDiffModalOpen || document.querySelector('[role="dialog"][data-state="open"]')) {
      toast.warning("请先关闭当前弹窗后再拖拽导入新快照");
      return;
    }
    const file = e.dataTransfer.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onerror = () => {
      toast.error("读取文件失败，请重试");
    };
    reader.onload = async (event) => {
      const content = String(event.target?.result || "");
      if (!content.trim()) {
        toast.warning("请提供有效的 JSON 快照文件");
        return;
      }
      if (rawSnapshot && (undoStack.length > 0 || rawSnapshot !== initialSnapshot)) {
        const ok = await confirmAction({
          title: "覆盖当前快照确认",
          message: "当前工作台存在未保存或未导出的修改，导入新快照将覆盖当前状态并重置撤销记录。确定继续吗？",
          confirmLabel: "确认导入",
          destructive: true,
        });
        if (!ok) return;
      }
      try {
        loadSnapshot(content, file.name);
        toast.success(`已载入快照「${file.name}」`);
      } catch (err: any) {
        toast.error(err?.message || "解析快照失败");
      }
    };
    reader.readAsText(file);
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      style={{
        display: "flex",
        height: "100vh",
        width: "100vw",
        overflow: "hidden",
        backgroundColor: "var(--bg-canvas)",
        color: "var(--text-main)",
        position: "relative",
      }}
    >
      {/* Drag & Drop Overlay */}
      {isDragOver && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "var(--accent-subtle)",
            backdropFilter: "blur(4px)",
            border: "3px dashed var(--accent-solid)",
            zIndex: 999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              padding: "1.25rem 2.5rem",
              backgroundColor: "var(--bg-card)",
              borderRadius: "9999px",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.2)",
              color: "var(--accent-text)",
              fontWeight: 700,
              fontSize: "1.1rem",
            }}
          >
            松开以导入 Sidebery 快照 JSON
          </div>
        </div>
      )}

      {/* Left Sidebar Navigation */}
      <AppSidebar />

      {/* Main Content Area */}
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          minWidth: 0,
          overflow: "hidden",
          position: "relative",
        }}
      >
        <main
          style={{
            flex: 1,
            overflowY: "hidden",
            position: "relative",
            paddingBottom: 0,
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
          }}
        >
          {workbenchMounted && (
            <div
              className={activePage === "workbench" ? "sr-page-enter" : undefined}
              data-nav-direction={navDirectionRef.current}
              style={{
                flex: 1,
                minHeight: 0,
                display: activePage === "workbench" ? "flex" : "none",
                flexDirection: "column",
                overflow: "hidden",
              }}
            >
              <WorkbenchView isActive={activePage === "workbench"} />
            </div>
          )}

          {activePage !== "workbench" && (
            <div
              key={activePage}
              className="sr-page-enter"
              data-nav-direction={navDirectionRef.current}
              style={{
                flex: 1,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
              }}
            >
              {activePage === "process" && <ProcessPage />}

              {activePage === "rules" && <RulesPage />}

              {activePage === "ai" && <AIPage />}

              {activePage === "settings" && <SettingsPage />}
            </div>
          )}
        </main>
      </div>

      <AIDiffModal isOpen={isAIDiffModalOpen} onClose={() => setIsAIDiffModalOpen(false)} />
      <AIMergeReportModal
        isOpen={Boolean(activeMergeReport)}
        report={activeMergeReport}
        onClose={() => setActiveMergeReport(null)}
      />
      <OverviewHopup isOpen={isOverviewHopupOpen} onClose={() => setIsOverviewHopupOpen(false)} />
      <FeedbackHost />
    </div>
  );
}
