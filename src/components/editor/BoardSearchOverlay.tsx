"use client";

/**
 * The board's search result list. It is a plain anchored list, not a popover:
 * the search box keeps focus and typing while it is open, and nothing about it
 * is modal.
 */

import React from "react";
import { Copy } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { extractDomain } from "@/utils/urlHelper";
import { getTabSearchErrorMessage, type TabSearchRegexError } from "@/utils/tabSearch";
import type { BoardSearchResult } from "@/services/boardColumns";
import { copyTabUrl, openTabUrl } from "./workbenchParts";

interface BoardSearchOverlayProps {
  id: string;
  results: BoardSearchResult[];
  total: number;
  error?: TabSearchRegexError | null;
  selectedIds: Set<string>;
  activeIndex: number;
  onToggleSelect: (id: string) => void;
  onMakeColumn: () => void;
  onHighlight: (index: number) => void;
}

export function BoardSearchOverlay({
  id,
  results,
  total,
  error,
  selectedIds,
  activeIndex,
  onToggleSelect,
  onMakeColumn,
  onHighlight,
}: BoardSearchOverlayProps) {
  const errorMessage = getTabSearchErrorMessage(error);
  return (
    // Keeping the search box focused while the list is clicked.
    <div className="wb-c-pop" onMouseDown={(e) => e.preventDefault()}>
      <div className="wb-c-pop-head">
        <span className={errorMessage ? "text-[var(--danger)]" : undefined}>
          {errorMessage
            ? errorMessage
            : `${total} 个结果${total > results.length ? `（显示前 ${results.length} 条）` : ""}`}
        </span>
        <button
          type="button"
          className="wb-c-pop-make"
          disabled={Boolean(errorMessage)}
          onClick={onMakeColumn}
        >
          把这次搜索做成列
        </button>
      </div>

      <ul className="wb-c-pop-list" id={id} role="listbox" aria-label="搜索结果">
        {results.map((result, index) => (
          <li
            key={result.id}
            id={`${id}-row-${index}`}
            role="option"
            aria-selected={index === activeIndex}
            data-active={index === activeIndex}
            className="wb-c-pop-row"
            onMouseMove={() => onHighlight(index)}
          >
            <Checkbox
              size="sm"
              ariaLabel={`选择 ${result.title}`}
              checked={selectedIds.has(result.id)}
              onChange={() => onToggleSelect(result.id)}
            />
            <button
              type="button"
              className="wb-c-pop-main"
              title={`${result.title}\n${result.url}`}
              onClick={() => openTabUrl(result.url)}
            >
              <span className="wb-c-pop-title">{result.title}</span>
              <span className="wb-c-pop-meta">
                {result.panelName} · {extractDomain(result.url)}
              </span>
            </button>
            <button
              type="button"
              className="wb-c-pop-copy"
              title="复制网址"
              aria-label={`复制网址：${result.title}`}
              onClick={() => copyTabUrl(result.url)}
            >
              <Copy size={12} />
            </button>
          </li>
        ))}
        {results.length === 0 && (
          <li className="wb-c-pop-empty">{errorMessage || "无匹配标签"}</li>
        )}
      </ul>
    </div>
  );
}
