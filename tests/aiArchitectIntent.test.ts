import assert from "node:assert/strict";
import {
  formatCategorySkeletonForPrompt,
  formatCorrectionExamplesForPrompt,
  formatOutlineForPrompt,
  formatSkeletonDraftText,
  importSkeletonFromSnapshot,
  nextSkeletonPresetName,
  parseSkeletonDraftText,
  recordCorrectionExample,
  resolveSkeletonDraftText,
} from "../src/services/aiArchitectIntentAdapter";
import {
  buildClusterSplitPrompt,
  extractGrillRoundFromResponse,
  extractOutlineFromResponse,
} from "../src/services/aiArchitectEngine";
import {
  buildConfigData,
  normalizeConfigSections,
  parseBackupJson,
  serializeConfigBackup,
} from "../src/services/configBackup";
import type { SideberyPanel, SideberyTab } from "../src/types/sidebery";

export function runAiArchitectIntentTests(): void {
  const panels: Record<string, SideberyPanel> = {
    main: { id: "main", name: "主面板" },
    work: { id: "work", name: "工作项目" },
    read: { id: "read", name: "长期资料" },
  };
  const tabs: SideberyTab[] = [
    { id: 1, title: "AI 工具", url: "about:blank", panelId: "main", parentId: -1, lvl: 0, isGroup: true },
    { id: 2, title: "嵌套子组", url: "about:blank", panelId: "main", parentId: 1, lvl: 1, isGroup: true },
    { id: 3, title: "工作项目", url: "about:blank", panelId: "main", parentId: -1, lvl: 0, isGroup: true },
    { id: 4, title: "普通标签", url: "https://example.com", panelId: "main", parentId: -1, lvl: 0 },
  ];

  const imported = importSkeletonFromSnapshot(tabs, panels);
  assert.deepEqual(
    imported.map((c) => c.name),
    ["工作项目", "长期资料", "AI 工具"],
    "importSkeletonFromSnapshot collects non-main panels and lvl=0 groups without duplicates"
  );

  const skeletonBlock = formatCategorySkeletonForPrompt([
    { name: "工作项目", description: "需求文档与代码库" },
    { name: "娱乐" },
  ]);
  assert.ok(
    skeletonBlock?.includes("工作项目（需求文档与代码库）") && skeletonBlock.includes("- 娱乐"),
    "formatCategorySkeletonForPrompt formats skeleton names and descriptions"
  );

  const draftText = formatSkeletonDraftText([
    { name: "工作项目", description: "需求文档与代码库" },
    { name: "娱乐" },
  ]);
  assert.equal(
    draftText,
    "工作项目: 需求文档与代码库\n娱乐",
    "formatSkeletonDraftText writes one category per line with optional description"
  );
  assert.equal(formatSkeletonDraftText(undefined), "", "formatSkeletonDraftText handles missing categories");
  assert.deepEqual(
    parseSkeletonDraftText(" 工作项目: 需求文档与代码库 \n\n娱乐\n工具：GitHub, CI\n空描述:"),
    [
      { name: "工作项目", description: "需求文档与代码库" },
      { name: "娱乐" },
      { name: "工具", description: "GitHub, CI" },
      { name: "空描述" },
    ],
    "parseSkeletonDraftText trims lines, accepts ASCII/full-width colons, and drops empty descriptions"
  );
  assert.equal(
    parseSkeletonDraftText(Array.from({ length: 20 }, (_, i) => `分类${i + 1}`).join("\n")).length,
    16,
    "parseSkeletonDraftText caps at 16 categories"
  );
  const skeletonPreset = {
    id: "skel_1",
    name: "工作",
    categories: [{ name: "项目", description: "研发" }, { name: "文档" }],
  };
  assert.equal(
    resolveSkeletonDraftText(undefined, skeletonPreset),
    "项目: 研发\n文档",
    "resolveSkeletonDraftText falls back to the active preset when no draft is stored"
  );
  assert.equal(
    resolveSkeletonDraftText("", skeletonPreset),
    "",
    "resolveSkeletonDraftText keeps an explicitly cleared draft empty"
  );
  assert.equal(
    resolveSkeletonDraftText("自定义", skeletonPreset),
    "自定义",
    "resolveSkeletonDraftText prefers a stored draft over the active preset"
  );
  assert.equal(nextSkeletonPresetName([]), "骨架 1", "nextSkeletonPresetName starts at 骨架 1");
  assert.equal(
    nextSkeletonPresetName([{ name: "骨架 1" }, { name: "骨架 3" }]),
    "骨架 4",
    "nextSkeletonPresetName continues past the highest existing number instead of colliding after deletions"
  );
  assert.equal(
    nextSkeletonPresetName([{ name: "工作骨架" }]),
    "骨架 1",
    "nextSkeletonPresetName ignores presets without the 骨架 N pattern"
  );

  let corrections = recordCorrectionExample([], {
    clusterLabel: "GitHub Issues",
    domains: ["github.com"],
    targetCategory: "工作项目",
    timestamp: 100,
  });
  corrections = recordCorrectionExample(corrections, {
    clusterLabel: "GitHub Issues",
    domains: ["github.com"],
    targetCategory: "开源研究",
    timestamp: 200,
  });
  assert.equal(corrections.length, 1, "recordCorrectionExample deduplicates by clusterLabel");
  assert.equal(corrections[0].targetCategory, "开源研究");
  assert.ok(
    formatCorrectionExamplesForPrompt(corrections)?.includes("归入「开源研究」"),
    "formatCorrectionExamplesForPrompt formats few-shot samples"
  );

  const rawOutline = `以下是推荐的分类大纲：\n\`\`\`json\n{\n  "notes": "按工作流划分",\n  "categories": [\n    { "name": "工作项目", "description": "研发与文档", "expectedThemes": ["GitHub", "Jira"] },\n    { "name": "AI 工具", "expectedThemes": ["ChatGPT", "Claude"] }\n  ]\n}\n\`\`\``;
  const parsedOutline = extractOutlineFromResponse(rawOutline);
  assert.ok(parsedOutline.outline, "extractOutlineFromResponse parses valid outline JSON");
  assert.equal(parsedOutline.outline?.categories.length, 2);
  assert.equal(parsedOutline.outline?.categories[0].expectedThemes[0], "GitHub");
  assert.ok(!parsedOutline.cleanedText.includes("```json"), "cleanedText strips JSON fence");
  assert.ok(
    formatOutlineForPrompt(parsedOutline.outline)?.includes("严格按此大纲映射微簇"),
    "formatOutlineForPrompt renders confirmed outline contract"
  );

  const splitPrompt = buildClusterSplitPrompt(
    {
      id: "m1",
      labelHint: "杂烩微簇",
      tabIds: ["1", "2"],
      tabCount: 2,
      domains: ["github.com", "youtube.com"],
      sampleTitles: ["Repo", "Music"],
      sourcePanelIds: ["main"],
      sourcePanelNames: ["主面板"],
      cohesionReason: "tail_misc",
      keywords: [],
    },
    tabs,
    undefined,
    ["工作项目", "娱乐"]
  );
  assert.ok(
    splitPrompt.includes("工作项目") && splitPrompt.includes("娱乐"),
    "buildClusterSplitPrompt includes targetCategoryNames when provided"
  );

  const envelope = buildConfigData(
    {
      uiSettings: {
        ruleAssistantActions: ["group"],
        ruleAssistantLimit: 0,
        ruleAssistantCurrentPanel: false,
        ruleAssistantSaveDisabled: false,
        ruleAssistantOnlyNewHits: false,
        refineGoal: "names",
        refineIncludeTitles: true,
        hideSidebarOverviewCard: false,
        hideEmptyPanels: false,
        aiArchitectSkipOutline: true,
        aiArchitectActiveSkeletonId: "skel_1",
        aiArchitectSkeletonDraft: "项目: 研发\n文档",
        aiArchitectSkeletonPresets: [
          { id: "skel_1", name: "工作", categories: [{ name: "项目", description: "研发" }] },
        ],
        aiArchitectCorrections: [
          { clusterLabel: "Docs", domains: ["react.dev"], targetCategory: "项目", timestamp: 123 },
        ],
      },
    } as any,
    { sections: ["ui"] }
  );
  const parsedBackup = parseBackupJson(serializeConfigBackup(envelope));
  assert.equal(parsedBackup.kind, "config");
  if (parsedBackup.kind === "config") {
    const normalized = normalizeConfigSections(parsedBackup.envelope.sections);
    assert.equal(normalized.sections.ui?.aiArchitectSkipOutline, true);
    assert.equal(normalized.sections.ui?.aiArchitectSkeletonPresets?.[0]?.name, "工作");
    assert.equal(
      normalized.sections.ui?.aiArchitectSkeletonDraft,
      "项目: 研发\n文档",
      "normalizeConfigSections preserves the persisted skeleton draft"
    );
    assert.equal(normalized.sections.ui?.aiArchitectCorrections?.[0]?.targetCategory, "项目");
  }

  const invalidDraft = normalizeConfigSections({ ui: { aiArchitectSkeletonDraft: 42 } });
  assert.equal(invalidDraft.sections.ui?.aiArchitectSkeletonDraft, undefined);
  assert.ok(
    invalidDraft.warnings.some((w) => w.includes("aiArchitectSkeletonDraft")),
    "normalizeConfigSections rejects a non-string skeleton draft with a warning"
  );

  const rawGrill = `先确认两处关键边界。\n\`\`\`json\n{\n  "round": 1,\n  "done": false,\n  "questions": [\n    {\n      "id": "Q1",\n      "title": "跨面板迁移",\n      "question": "是否允许把主面板里的开发页迁入「工作」面板？",\n      "options": [\n        { "id": "yes", "label": "允许迁入工作面板（推荐）", "answerText": "Q1: 允许迁入工作面板", "isRecommended": true },\n        { "id": "no", "label": "保留在原面板", "answerText": "Q1: 保留在原面板，不跨面板" }\n      ]\n    }\n  ]\n}\n\`\`\``;
  const parsedGrill = extractGrillRoundFromResponse(rawGrill, 1);
  assert.equal(parsedGrill.grillRound.round, 1);
  assert.equal(parsedGrill.grillRound.done, false);
  assert.equal(parsedGrill.grillRound.questions.length, 1);
  assert.equal(parsedGrill.grillRound.questions[0].options[0].isRecommended, true);
  assert.ok(!parsedGrill.cleanedText.includes("```json"), "grill cleanedText strips JSON fence");

  const doneGrill = extractGrillRoundFromResponse(
    `边界已全部对齐。\n\`\`\`json\n{\n  "round": 2,\n  "done": true,\n  "summary": "保留原面板边界，按工作流分 5 类",\n  "questions": [],\n  "suggestedSkeleton": [{ "name": "工作项目", "description": "研发与文档" }]\n}\n\`\`\``,
    2
  );
  assert.equal(doneGrill.grillRound.done, true);
  assert.equal(doneGrill.grillRound.suggestedSkeleton?.[0]?.name, "工作项目");

  const fiveOptionGrill = extractGrillRoundFromResponse(
    `请选择策略。\n\`\`\`json\n{\n  "round": 1,\n  "done": false,\n  "questions": [\n    {\n      "id": "Q1",\n      "title": "归组策略",\n      "question": "如何处理散落标签页？",\n      "options": [\n        { "id": "o1", "label": "原地归组", "answerText": "Q1: 原地归组", "isRecommended": true },\n        { "id": "o2", "label": "跨面板聚合", "answerText": "Q1: 跨面板聚合" },\n        { "id": "o3", "label": "按项目拆分", "answerText": "Q1: 按项目拆分" },\n        { "id": "o4", "label": "收拢进待整理", "answerText": "Q1: 收拢进待整理" },\n        { "id": "o5", "label": "暂不移动", "answerText": "Q1: 暂不移动" },\n        { "id": "o6", "label": "按域名分组", "answerText": "Q1: 按域名分组" },\n        { "id": "o7", "label": "超出上限应截断", "answerText": "Q1: 超出上限" }\n      ]\n    }\n  ]\n}\n\`\`\``,
    1
  );
  assert.equal(
    fiveOptionGrill.grillRound.questions[0].options.length,
    6,
    "extractGrillRoundFromResponse keeps up to 6 distinct options per question"
  );

  console.log("AI Architect intent alignment tests passed.");
}

if (typeof require !== "undefined" && require.main === module) {
  runAiArchitectIntentTests();
}
