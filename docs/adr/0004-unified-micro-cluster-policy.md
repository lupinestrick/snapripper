# 0004. Unified Micro-Cluster Policy and Explicit Coupling Controls

Date: 2026-12-20
Status: Accepted

## Context

Micro-cluster grouping previously split its settings across two sparse dialogs (`local` with a single granularity toggle and `ai` with two flags), while key thresholds (`simThreshold`, `maxClusters`, minimum cluster size, path bucketing depth, and subtree/group locks) were hardcoded inside `tabClusterEngine.ts`.

At the same time, `aiTaggingConfig.clusterCoupling` defaulted to `true`, letting Topic Tags reshape local tail-rescue buckets and allowing AI refinement to write back high-purity cluster tags without exposing that coupling from the clustering UI. `clusterGranularity` was also kept as ephemeral component state inside `ProcessPage.tsx`.

## Decision

1. **Single unified dialog**: Merge local and AI cluster settings into one 「微簇聚拢设置」 modal organized into four sections (`基础聚拢`, `结构保护`, `AI 聚拢`, `跨模块联动`) with a live summary readout and a reset-to-preset control.
2. **Shared engine, explicit coupling**: Keep one underlying clustering engine shared between the Process Center and AI Architect, but expose explicit controls for `clusterCoupling` (whether AI Topic Tags act as prior signals) and hub-domain tag-inheritance protection.
3. **Presets over raw tuning by default**: Keep `粗略 / 均衡 / 精细` as one-click presets, persist the full `Clustering Policy` in `useConfigStore` (and `configBackup.ts`), and display a lightweight `自定义` badge on the main card when any fine-grained threshold diverges from a preset.
4. **Separate structural protections**: Split protection of ungrouped nested subtrees (`tree_subtree`) from native folded groups (`group_subtree`) so loosening subtree grouping never accidentally dissolves user-authored groups.

## Consequences

- Users gain full predictability and live feedback when tuning micro-clusters without duplicating engine logic across Process Center and AI Architect.
- AI Architect continues consuming the shared clustering engine by default, while remaining insulated from unintended coupling changes through explicit flags.
- Existing tests and saved configs remain backward-compatible via defaults mapped from the previous `coarse` / `balanced` / `fine` presets.
