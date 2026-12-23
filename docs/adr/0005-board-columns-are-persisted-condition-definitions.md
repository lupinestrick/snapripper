# 0005. Board Columns are condition definitions evaluated live, not frozen results

Date: 2026-12-23
Status: Accepted

## Context

The **Workbench Board** style originally derived one lane per **Snapshot Panel** and rendered whatever the global workbench filters produced. Users needed lanes they can close and add on their own — including lanes built from a filter or from a search — and needed the board to stop depending on the filter state shared with the classic tree and the ledger.

## Decision

A **Board Column** is a definition, not a frozen result. A **Panel Column** is derived from the panels of the current snapshot — only its closed flag is remembered, by panel id and name, and a closed mark that matches no panel of the current snapshot is dropped — so it appears and disappears with the snapshot and never goes stale. A **Filter Column** stores its conditions (panel, search text, **Rule**, **AI Tag**, container, only-unmatched, only-pinned, only-duplicates) plus an optional user-supplied name in the configuration store, so it survives reloads, snapshot changes, and config backup export/import, and is re-evaluated against the current snapshot on every render. Closing a column only hides it and is remembered; a **Filter Column** whose referenced rule, container, panel, or tag no longer exists is shown as stale instead of being deleted. Importing the ui section of a config backup replaces the stored column definitions wholesale; a backup without that key leaves them untouched. The board neither reads nor writes the global workbench filters.

## Considered Options

- **Freeze the matching tab ids inside the column**: Rejected because the lane would go stale after a delete, move, or re-tagging, could not survive a new snapshot, and could not travel through a config backup.
- **Keep column definitions session-only**: Rejected because rebuilding the whole board after every reload defeats the purpose of a saved layout.
- **Reuse the global workbench filters for the board**: Rejected because one filter state cannot express several lanes at once and would keep the board coupled to the classic tree and the ledger.

## Consequences

- The column key must be registered in the UI settings defaults and validated by an explicit array branch in the config backup importer; unknown or malformed entries are dropped with a warning.
- A column can legitimately be empty or stale, so the board renders an empty-lane and a stale-lane state instead of removing the lane.
- Adding, closing, restoring, renaming, editing, and deleting columns are view configuration and stay out of the undo/redo history, which covers tab data only.
