import React, { useMemo } from "react";
import { createListCollection, Select as ArkSelect } from "@ark-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import { input } from "@/../styled-system/recipes";

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  pill?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ pill = true, className = "", style, ...props }, ref) => {
    const classes = input({ size: "sm" });
    return (
      <select
        ref={ref}
        className={`${classes} ${className}`}
        style={{
          borderRadius: pill ? "9999px" : "var(--radius-btn, 6px)",
          backgroundColor: "var(--bg-card)",
          border: "1px solid var(--border-subtle)",
          color: "var(--text-main)",
          padding: "0.35rem 0.85rem",
          outline: "none",
          fontSize: "0.8rem",
          cursor: "pointer",
          ...style,
        }}
        {...props}
      />
    );
  }
);
Select.displayName = "Select";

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
  disabled?: boolean;
  controlWidth?: string;
  stackVertical?: boolean;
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
  disabled,
  controlWidth,
  stackVertical,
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
      {label && <ArkSelect.Label>{label}</ArkSelect.Label>}
      <ArkSelect.Control style={stackVertical ? { width: "100%" } : controlWidth ? { width: controlWidth } : undefined}>
        <ArkSelect.Trigger type="button" disabled={disabled}>
          <ArkSelect.ValueText placeholder={placeholder || label} />
          <ArkSelect.Indicator>
            <ChevronDown size={14} aria-hidden="true" />
          </ArkSelect.Indicator>
        </ArkSelect.Trigger>
      </ArkSelect.Control>
      <ArkSelect.Positioner style={{ zIndex: 1300 }}>
        <ArkSelect.Content>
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
    </ArkSelect.Root>
  );
}
