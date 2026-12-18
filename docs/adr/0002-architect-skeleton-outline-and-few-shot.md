# AI Architect supports optional outline-first generation with persisted category skeletons

To align **Reorganization Schemes** with user intent and eliminate cross-session drift, **AI Architect** supports persisted **Category Skeleton** presets (editable or imported from snapshot panels/groups) and compact few-shot correction examples captured from manual cluster adjustments. Generation defaults to an optional two-stage flow—first aligning a lightweight **Scheme Outline** before assigning all **Micro-Clusters**—with a toggle to skip directly to full scheme generation, while `mixed_topic_category` and cross-skeleton clusters surface targeted split-and-reassign actions via `splitClusterWithAI`.

## Considered Options

- **Single-shot prompt tuning only**: Rejected because free-text prompts cannot reliably lock user-specific taxonomy names or retain manual corrections across snapshots.
- **Mandatory two-stage outline for every run**: Rejected because experienced users or simple snapshots benefit from a direct-generation toggle that skips the extra turn.
