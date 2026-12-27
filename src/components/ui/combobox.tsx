"use client";

import React, { useEffect, useRef } from "react";
import { Popover as RadixPopover } from "radix-ui";
import { useDialogPortalContainer } from "@/components/ui/dialog";
import { resolveListboxKeyAction } from "@/utils/listbox";
import { cn } from "@/lib/utils";

export interface EditableComboboxProps<T> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: readonly T[];
  getOptionValue: (option: T) => string;
  selectedValue?: string;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onSelect: (option: T) => void;
  listboxId: string;
  listboxLabel: string;
  optionIdPrefix: string;
  emptyContent?: React.ReactNode;
  headerContent?: React.ReactNode;
  renderOption: (
    option: T,
    state: { index: number; isSelected: boolean; isHighlighted: boolean }
  ) => React.ReactNode;
  getOptionTitle?: (option: T) => string | undefined;
  optionClassName?: (state: {
    index: number;
    isSelected: boolean;
    isHighlighted: boolean;
  }) => string;
  onDismiss?: () => void;
  className?: string;
  contentClassName?: string;
  maxHeight?: number | string;
  sideOffset?: number;
  zIndex?: number;
  showContent?: boolean;
  children: (helpers: {
    handleKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
    activeDescendantId: string | undefined;
    contentRef: React.RefObject<HTMLDivElement | null>;
  }) => React.ReactNode;
}

/**
 * 可输入建议框（Editable Combobox）：基于 Radix UI Popover + listbox/option 语义。
 * 输入框保持自由编辑，方向键/Home/End/Enter/Escape 统一遵循 resolveListboxKeyAction；
 * 列表展开时按 Escape 仅收起列表并阻止冒泡关闭外层 Dialog。
 */
export function EditableCombobox<T>({
  open,
  onOpenChange,
  options,
  getOptionValue,
  selectedValue,
  activeIndex,
  onActiveIndexChange,
  onSelect,
  listboxId,
  listboxLabel,
  optionIdPrefix,
  emptyContent,
  headerContent,
  renderOption,
  getOptionTitle,
  optionClassName,
  onDismiss,
  className,
  contentClassName,
  maxHeight = 240,
  sideOffset = 4,
  zIndex = 1350,
  showContent = true,
  children,
}: EditableComboboxProps<T>) {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const dialogPortalContainer = useDialogPortalContainer();
  const isActuallyOpen = open && showContent;

  const dismiss = () => {
    if (onDismiss) {
      onDismiss();
    } else {
      onOpenChange(false);
    }
  };

  // Ensure Escape inside the combobox or its popup closes only the dropdown
  // and never bubbles up to dismiss an enclosing Radix Dialog.
  useEffect(() => {
    if (!isActuallyOpen) return;
    const handleCaptureKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as Node | null;
      if (
        target &&
        !anchorRef.current?.contains(target) &&
        !contentRef.current?.contains(target)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      dismiss();
    };
    document.addEventListener("keydown", handleCaptureKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleCaptureKeyDown, true);
    };
  });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const action = resolveListboxKeyAction(e.key, {
      isOpen: isActuallyOpen,
      count: options.length,
      activeIndex,
    });
    if (action.type === "none") return;
    e.preventDefault();
    if (action.type === "open") {
      onOpenChange(true);
      onActiveIndexChange(action.index);
    } else if (action.type === "move") {
      onActiveIndexChange(action.index);
    } else if (action.type === "select") {
      const picked = options[action.index];
      if (picked !== undefined) onSelect(picked);
    } else if (action.type === "close") {
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation?.();
      dismiss();
    }
  };

  const activeDescendantId =
    isActuallyOpen && activeIndex >= 0
      ? `${optionIdPrefix}-${activeIndex}`
      : undefined;

  return (
    <RadixPopover.Root
      open={isActuallyOpen}
      modal={false}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) dismiss();
        else onOpenChange(true);
      }}
    >
      <RadixPopover.Anchor asChild>
        <div
          ref={anchorRef}
          data-slot="combobox"
          className={cn("relative", className)}
        >
          {children({ handleKeyDown, activeDescendantId, contentRef })}
        </div>
      </RadixPopover.Anchor>

      <RadixPopover.Portal
        container={dialogPortalContainer?.current ?? undefined}
      >
        <RadixPopover.Content
          ref={contentRef}
          id={listboxId}
          role="listbox"
          aria-label={listboxLabel}
          data-slot="combobox-content"
          side="bottom"
          align="start"
          sideOffset={sideOffset}
          avoidCollisions
          collisionPadding={8}
          data-z={String(zIndex)}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            const target = e.target as Node | null;
            if (target && anchorRef.current?.contains(target)) {
              e.preventDefault();
            }
          }}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            dismiss();
          }}
          className={cn(
            "sr-popover flex flex-col gap-0.5 overflow-y-auto rounded-[0.65rem] border border-border bg-card p-[0.35rem] shadow-[var(--shadow-popover)]",
            contentClassName
          )}
          style={{
            minWidth: "var(--radix-popover-trigger-width)",
            maxWidth: "var(--radix-popover-trigger-width)",
            maxHeight:
              typeof maxHeight === "number" ? `${maxHeight}px` : maxHeight,
            zIndex,
          }}
        >
          {headerContent}
          {options.length === 0
            ? emptyContent
            : options.map((option, index) => {
                const value = getOptionValue(option);
                const isSelected = selectedValue === value;
                const isHighlighted = index === activeIndex;
                return (
                  <div
                    key={value}
                    id={`${optionIdPrefix}-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    data-slot="combobox-option"
                    data-highlighted={isHighlighted ? "" : undefined}
                    data-state={isSelected ? "checked" : "unchecked"}
                    title={getOptionTitle?.(option)}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => onActiveIndexChange(index)}
                    onClick={() => onSelect(option)}
                    className={cn(
                      "flex w-full shrink-0 cursor-pointer items-center justify-between rounded-[0.45rem] border px-[0.65rem] py-[0.4rem] text-left text-[0.8rem] leading-[1.4] outline-none transition-colors duration-100",
                      isHighlighted
                        ? "border-[var(--accent-border)]"
                        : "border-transparent",
                      isHighlighted || isSelected
                        ? "bg-accent text-accent-foreground"
                        : "bg-transparent text-foreground",
                      optionClassName?.({ index, isSelected, isHighlighted })
                    )}
                  >
                    {renderOption(option, { index, isSelected, isHighlighted })}
                  </div>
                );
              })}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
