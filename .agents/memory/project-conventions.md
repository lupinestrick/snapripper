---
type: project
created: 2026-05-25
updated: 2026-12-27
---

# Project Conventions

## Git Workflow
- Always create a new dedicated branch for major code changes.
- Branch name format should follow: `feature/[task-slug]` or `fix/[bug-slug]`.

## Supported AI platforms (AG Kit)
- AG Kit **only supports Gemini CLI and Google Antigravity**.
- Do not claim compatibility with Claude Code, Cursor, Copilot, Windsurf, or other assistants unless the user explicitly expands scope.
- Copy on the website, docs, FAQ, README, and marketing should describe AG Kit as a toolkit for Gemini CLI / Antigravity-style agent setups.

## UI & Copy Conventions
- Use shadcn/ui primitives built on Radix UI (`radix-ui`) + Tailwind CSS v4 (`cva` + `cn()`), bridged to the 14-theme CSS variable system (`@theme inline` in `src/app/globals.css`).
- Maintain WCAG AA contrast (≥ 4.5:1) using semantic theme tokens rather than hardcoded `#fff` / `#ffffff` / `text-white`.
- Preserve the `classic` confirm dialog layout for destructive/confirmation flows.
- Keep feature content and UI copy concise and restrained: avoid bloat, redundant explanations, and excessive descriptive text.
