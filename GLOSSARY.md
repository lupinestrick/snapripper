# SnapRipper

Browser tab snapshot organizer combining local structural clustering, semantic tagging, and AI-assisted reorganization.

## Language

**AI Architect**:
The reorganization planner that groups a snapshot's **Micro-Clusters** into named categories to produce a **Reorganization Scheme**.
_Avoid_: Auto-tagger, rule matcher

**Micro-Cluster**:
A locally grouped set of tabs sharing a domain, URL prefix, or structural proximity within a snapshot.
_Avoid_: Category, folder

**Topic Tag**:
A semantic label describing a tab's subject matter, eligible to inform **AI Architect** and **Scheme Quality** evaluation.
_Avoid_: Status tag, workflow tag

**Status Tag**:
A workflow marker on a tab (such as pending read or archive) that stays isolated from **AI Architect** and **Scheme Quality** signals.
_Avoid_: Topic tag

**Reorganization Scheme**:
A proposed mapping from **Micro-Clusters** to target categories produced by **AI Architect**.
_Avoid_: Rule set

**Category Skeleton**:
A user-defined or preset list of target category names and boundary descriptions that anchors **AI Architect** naming and grouping.
_Avoid_: Hard rule, tag vocabulary

**Scheme Outline**:
A lightweight intermediate category plan (names, boundaries, and expected themes) confirmed before full **Micro-Cluster** assignment in two-stage generation.
_Avoid_: Final scheme, draft diff

**Scheme Quality**:
The structural health and **Topic Tag** coherence evaluation of a **Reorganization Scheme** used to detect fragmentation, mixed catch-all categories, and misassignments.
_Avoid_: Rule validation

**Rule Engine**:
Deterministic user-authored matching rules kept separate from **AI Architect** by default, and optionally exposed as read-only soft priors when enabled.
_Avoid_: AI classifier

**Exempt Tab**:
A tab protected from reorganization, deduplication, and grouping by being pinned, an internal browser page, matched by custom exempt patterns, or claimed by an `exempt` rule.
_Avoid_: Ignored tab, locked tab
