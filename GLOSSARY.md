# SnapRipper

Browser tab snapshot organizer combining local structural clustering, semantic tagging, and AI-assisted reorganization.

## Language

**AI Architect**:
The reorganization planner that groups a snapshot's **Micro-Clusters** into named categories to produce a **Reorganization Scheme**.
_Avoid_: Auto-tagger, rule matcher

**Micro-Cluster**:
A locally grouped set of tabs sharing a domain, URL prefix, or structural proximity within a snapshot.
_Avoid_: Category, folder

**Clustering Policy**:
The persisted set of thresholds and protection toggles governing how **Micro-Clusters** are formed, bounded, and optionally refined by AI.
_Avoid_: Granularity mode, rule config

**Multi-Topic Hub Domain**:
A broad platform domain (such as a code host, video site, or community forum) whose URLs span unrelated subjects, protected by default from single-tag cluster inheritance.
_Avoid_: Blacklist domain, exempt domain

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

**Rule**:
A user-authored, priority-ordered statement that claims the tabs matching its conditions and applies one action to them; evaluated by the **Rule Engine**.
_Avoid_: Filter, classifier, category

**Rule Engine**:
Deterministic user-authored matching rules kept separate from **AI Architect** by default, and optionally exposed as read-only soft priors when enabled.
_Avoid_: AI classifier

**Rule Library**:
The ordered set of **Rules** the **Rule Engine** evaluates; earlier rules have higher priority.
_Avoid_: Rule set, rule list

**Rule Draft**:
A new **Rule** being composed before it joins the **Rule Library**; the **Rule Engine** never evaluates it.
_Avoid_: Pending rule, unsaved rule

**Eligible Tab**:
A tab the **Rule Engine** may claim: not exempted by the current exemption settings (pinned tabs and internal or custom-exempted pages), and not a group tab.
_Avoid_: Active tab, matched tab

**Potential Hit**:
An **Eligible Tab** whose fields satisfy a **Rule**'s conditions, whether or not the rule is enabled or a higher-priority rule claims the tab first.
_Avoid_: Match, raw hit

**Effective Hit**:
A **Potential Hit** that an enabled **Rule** claims because no higher-priority enabled rule matches the tab.
_Avoid_: Hit, actual hit

**Shadowed Hit**:
A **Potential Hit** of an enabled **Rule** that a higher-priority enabled **Rule** claims instead.
_Avoid_: Conflict, overlap

**Exempt Tab**:
A tab protected from reorganization, deduplication, and grouping by being pinned, an internal browser page, matched by custom exempt patterns, or claimed by an `exempt` rule.
_Avoid_: Ignored tab, locked tab

**Thinking Effort**:
The user-selected depth of model reasoning applied to AI calls, from off through auto, low, medium, to high; a single global setting shared by every AI feature.
_Avoid_: Reasoning effort, thinking strength, 推理强度

**Snapshot Panel**:
A named container of tabs as it existed in the captured browser session; a tab belongs to exactly one.

**Workbench Board**:
The workbench style that lays a snapshot out as side-by-side **Board Columns** instead of a single tree.
_Avoid_: Panel view, 分栏视图

**Board Column**:
A lane of the **Workbench Board** that can be closed and added on its own, whose contents are derived from one **Snapshot Panel** or one saved set of conditions.
_Avoid_: Board, panel, card

**Board Card**:
A single tab as shown inside a **Board Column**.
_Avoid_: Panel, tile

**Panel Column**:
A **Board Column** whose contents are the tabs of one **Snapshot Panel**.
_Avoid_: Panel, 面板

**Filter Column**:
A **Board Column** whose contents are the tabs matching one saved set of conditions, which may cite a **Rule**.
_Avoid_: Rule column, 规则列, 搜索列

**AI Tag**:
Any tag AI tagging assigns to a tab, which may be a **Topic Tag** or a **Status Tag**.
_Avoid_: Auto label, 自动标签
