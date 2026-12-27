"use client";

import React, { useState } from "react";
import { Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

interface MarkdownViewProps {
  content: string;
}

/**
 * 轻量级无外部依赖 JSON 语法高亮
 */
function highlightJSON(code: string): React.ReactNode[] {
  const tokenRegex =
    /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\],:])/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;

  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(code)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index));
    }

    const token = match[0];
    let color = "var(--text-main)";

    if (token.startsWith('"')) {
      if (token.endsWith(":")) {
        // JSON key (keep trailing colon muted)
        const keyPart = token.slice(0, -1);
        nodes.push(
          <span key={`jk_${key++}`} className="font-semibold text-accent-foreground">
            {keyPart}
          </span>
        );
        nodes.push(
          <span key={`jc_${key++}`} className="text-muted-foreground">
            :
          </span>
        );
        lastIndex = tokenRegex.lastIndex;
        continue;
      } else {
        color = "var(--success, #10b981)";
      }
    } else if (/^(true|false|null)$/.test(token)) {
      color = "#c084fc";
    } else if (/^-?\d/.test(token)) {
      color = "var(--accent-secondary, var(--warning))";
    } else if (/^[{}\[\],:]$/.test(token)) {
      color = "var(--text-muted)";
    }

    nodes.push(
      <span key={`jt_${key++}`} style={{ color }}>
        {token}
      </span>
    );
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex));
  }
  return nodes;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const normalizedLang = lang.trim().toLowerCase();
  const trimmedCode = code.trim();
  const isJson =
    normalizedLang === "json" ||
    normalizedLang === "jsonc" ||
    (!normalizedLang && (trimmedCode.startsWith("{") || trimmedCode.startsWith("[")));

  return (
    <div className="my-[0.6rem] overflow-hidden rounded-[0.65rem] border border-border bg-card">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-muted px-[0.7rem] py-[0.35rem] text-[0.7rem] text-muted-foreground">
        <span className="font-[ui-monospace,SFMono-Regular,Menlo,monospace] font-semibold">
          {normalizedLang || (isJson ? "json" : "code")}
        </span>
        <Button
          variant="ghost"
          size="xs"
          onClick={handleCopy}
          className={cn(
            "min-h-0 px-1 py-0.5 text-[0.7rem]",
            copied ? "text-[var(--success,#10b981)]" : "text-muted-foreground"
          )}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? "已复制" : "复制"}</span>
        </Button>
      </div>
      <pre className="m-0 max-h-[360px] overflow-auto px-[0.85rem] py-[0.7rem] font-[ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace] text-[0.76rem] leading-[1.55] text-foreground">
        <code>{isJson ? highlightJSON(code) : code}</code>
      </pre>
    </div>
  );
}

/**
 * 轻量级无外部依赖的 Markdown 格式化渲染组件
 */
export const MarkdownView = React.memo(function MarkdownView({ content }: MarkdownViewProps) {
  const lines = content.split("\n");

  const elements: React.ReactNode[] = [];
  let currentList: React.ReactNode[] = [];
  let currentListType: "ul" | "ol" | null = null;

  const flushList = () => {
    if (currentList.length > 0) {
      const ListTag = currentListType === "ol" ? "ol" : "ul";
      elements.push(
        <ListTag
          key={`${ListTag}_${elements.length}`}
          className={cn(
            "my-2 ml-5 flex flex-col gap-1 pl-2",
            currentListType === "ol" ? "list-decimal" : "list-disc"
          )}
        >
          {currentList}
        </ListTag>
      );
      currentList = [];
      currentListType = null;
    }
  };

  const formatInline = (text: string): React.ReactNode => {
    // 解析 **粗体**、`代码`、[文本](https://...)
    const parts: React.ReactNode[] = [];
    let remaining = text;
    let keyIdx = 0;

    while (remaining.length > 0) {
      const boldMatch = remaining.match(/\*\*(.*?)\*\*/);
      const codeMatch = remaining.match(/`([^`]+)`/);
      const linkMatch = remaining.match(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/);

      let firstMatch:
        | { type: "bold" | "code"; index: number; length: number; content: string }
        | { type: "link"; index: number; length: number; content: string; href: string }
        | null = null;

      if (boldMatch && boldMatch.index !== undefined) {
        firstMatch = { type: "bold", index: boldMatch.index, length: boldMatch[0].length, content: boldMatch[1] };
      }

      if (codeMatch && codeMatch.index !== undefined) {
        if (!firstMatch || codeMatch.index < firstMatch.index) {
          firstMatch = { type: "code", index: codeMatch.index, length: codeMatch[0].length, content: codeMatch[1] };
        }
      }

      if (linkMatch && linkMatch.index !== undefined) {
        if (!firstMatch || linkMatch.index < firstMatch.index) {
          firstMatch = {
            type: "link",
            index: linkMatch.index,
            length: linkMatch[0].length,
            content: linkMatch[1],
            href: linkMatch[2],
          };
        }
      }

      if (!firstMatch) {
        parts.push(remaining);
        break;
      }

      if (firstMatch.index > 0) {
        parts.push(remaining.slice(0, firstMatch.index));
      }

      if (firstMatch.type === "bold") {
        parts.push(
          <strong key={`b_${keyIdx++}`} className="font-bold text-foreground">
            {firstMatch.content}
          </strong>
        );
      } else if (firstMatch.type === "link") {
        parts.push(
          <a
            key={`a_${keyIdx++}`}
            href={firstMatch.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-accent-foreground underline underline-offset-2"
          >
            {firstMatch.content}
          </a>
        );
      } else {
        parts.push(
          <code
            key={`c_${keyIdx++}`}
            className="rounded border border-[var(--border-subtle)] bg-muted px-[0.35rem] py-[0.1rem] font-mono text-[0.85em] text-accent-foreground"
          >
            {firstMatch.content}
          </code>
        );
      }

      remaining = remaining.slice(firstMatch.index + firstMatch.length);
    }

    return parts;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code blocks (```json ... ```)
    if (trimmed.startsWith("```")) {
      flushList();
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      elements.push(
        <CodeBlock key={`cb_${i}_${elements.length}`} lang={lang} code={codeLines.join("\n")} />
      );
      continue;
    }

    // 标题 H1, H2, H3
    if (trimmed.startsWith("### ")) {
      flushList();
      elements.push(
        <h4
          key={`h4_${i}`}
          className="mb-[0.35rem] mt-[0.85rem] text-[0.95rem] font-bold text-foreground"
        >
          {formatInline(trimmed.slice(4))}
        </h4>
      );
      continue;
    }

    if (trimmed.startsWith("## ")) {
      flushList();
      elements.push(
        <h3
          key={`h3_${i}`}
          className="mb-[0.45rem] mt-[1.1rem] text-[1.05rem] font-bold text-accent-foreground"
        >
          {formatInline(trimmed.slice(3))}
        </h3>
      );
      continue;
    }

    if (trimmed.startsWith("# ")) {
      flushList();
      elements.push(
        <h2
          key={`h2_${i}`}
          className="mb-2 mt-5 text-[1.2rem] font-extrabold text-foreground"
        >
          {formatInline(trimmed.slice(2))}
        </h2>
      );
      continue;
    }

    // 引用块
    if (trimmed.startsWith("> ")) {
      flushList();
      elements.push(
        <blockquote
          key={`bq_${i}`}
          className="my-2 border-l-[3px] border-l-[var(--accent)] pl-3 text-[0.85rem] italic text-muted-foreground"
        >
          {formatInline(trimmed.slice(2))}
        </blockquote>
      );
      continue;
    }

    // 列表项
    const isOrdered = /^\d+\.\s/.test(trimmed);
    const isUnordered = trimmed.startsWith("- ") || trimmed.startsWith("* ");
    if (isOrdered || isUnordered) {
      const targetType = isOrdered ? "ol" : "ul";
      if (currentListType && currentListType !== targetType) {
        flushList();
      }
      currentListType = targetType;
      const itemContent = trimmed.replace(/^[-*]\s+|^\d+\.\s+/, "");
      currentList.push(
        <li key={`li_${i}`} className="text-[0.85rem] leading-[1.5] text-foreground">
          {formatInline(itemContent)}
        </li>
      );
      continue;
    }

    // 分割线
    if (trimmed === "---" || trimmed === "***") {
      flushList();
      elements.push(
        <Separator
          key={`hr_${i}`}
          className="my-4"
        />
      );
      continue;
    }

    // 普通段落
    flushList();
    if (trimmed) {
      elements.push(
        <p
          key={`p_${i}`}
          className="mb-[0.4rem] text-[0.85rem] leading-[1.6] text-foreground"
        >
          {formatInline(line)}
        </p>
      );
    }
  }

  flushList();

  return <div className="break-words">{elements}</div>;
});
