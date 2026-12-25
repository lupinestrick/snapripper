import React, { useMemo } from "react";
import { createListCollection, Select as ArkSelect } from "@ark-ui/react/select";
import { Portal } from "@ark-ui/react/portal";
import { Check, ChevronDown } from "lucide-react";

export interface UnifiedSelectOption {
  label: string;
  value: string;
}

interface UnifiedSelectProps {
  label?: string;
  value: string;
  options: UnifiedSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  controlWidth?: string;
  stackVertical?: boolean;
  /** Optional action rendered under the label (e.g. "clear tags"). */
  labelAction?: React.ReactNode;
  /** Max height for the dropdown content. */
  contentMaxHeight?: string;
}

/**
 * 统一样式的 Ark UI 下拉选择器（复用 .sr-container-select 主题样式）
 */
export function UnifiedSelect({
  label,
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
  disabled,
  controlWidth,
  stackVertical,
  labelAction,
  contentMaxHeight,
}: UnifiedSelectProps) {
  const collection = useMemo(() => createListCollection({ items: options }), [options]);

  return (
    <ArkSelect.Root
      className="sr-container-select"
      collection={collection}
      value={[value]}
      disabled={disabled}
      onValueChange={({ value: [next] }) => {
        if (next !== undefined) onChange(next);
      }}
      positioning={{ placement: "bottom-end", sameWidth: true, gutter: 6, strategy: "fixed" }}
      lazyMount
      unmountOnExit
      style={
        stackVertical
          ? { flexDirection: "column", alignItems: "stretch", gap: "0.35rem" }
          : undefined
      }
    >
      {labelAction ? (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "0.15rem" }}>
          {label && <ArkSelect.Label>{label}</ArkSelect.Label>}
          {labelAction}
        </div>
      ) : (
        label && <ArkSelect.Label>{label}</ArkSelect.Label>
      )}
      <ArkSelect.Control style={stackVertical ? { width: "100%" } : controlWidth ? { width: controlWidth } : undefined}>
        <ArkSelect.Trigger type="button" disabled={disabled} aria-label={ariaLabel}>
          <ArkSelect.ValueText placeholder={placeholder || label} />
          <ArkSelect.Indicator>
            <ChevronDown size={14} aria-hidden="true" />
          </ArkSelect.Indicator>
        </ArkSelect.Trigger>
      </ArkSelect.Control>
      <Portal>
        <ArkSelect.Positioner className="sr-container-select-positioner" style={{ zIndex: 1300 }}>
          <ArkSelect.Content
            style={
              contentMaxHeight
                ? { maxHeight: contentMaxHeight, overflowY: "auto" }
                : undefined
            }
          >
            {collection.items.map((item) => (
              <ArkSelect.Item key={item.value} item={item}>
                <ArkSelect.ItemText>{item.label}</ArkSelect.ItemText>
                <ArkSelect.ItemIndicator>
                  <Check size={14} aria-hidden="true" />
                </ArkSelect.ItemIndicator>
              </ArkSelect.Item>
            ))}
          </ArkSelect.Content>
        </ArkSelect.Positioner>
      </Portal>
    </ArkSelect.Root>
  );
}
