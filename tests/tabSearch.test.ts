import assert from "node:assert/strict";
import type { SideberyTab } from "../src/types/sidebery";
import {
  buildMergedSearchRegexQuery,
  compileTabSearchMatcher,
  getTabSearchErrorMessage,
} from "../src/utils/tabSearch";
import { buildTreeFilterPredicate } from "../src/services/treeOperations";
import { buildBoardTabMatcher, searchBoardTabs } from "../src/services/boardColumns";

const TABS: SideberyTab[] = [
  { id: 1, parentId: -1, panelId: "dev", title: "OpenWrt Guide", url: "https://github.com/openwrt/openwrt" },
  { id: 2, parentId: -1, panelId: "dev", title: "RAX3000Q 刷机", url: "https://www.right.com.cn/forum/thread-1" },
  { id: 3, parentId: -1, panelId: "life", title: "Subreddit", url: "https://reddit.com/r/runtoJapan" },
  { id: 4, parentId: -1, panelId: "dev", title: "Issue #123", url: "https://example.org/issues/123" },
];

export function runTabSearchTests(): boolean {
  console.log("▶ Running Tab Search (Regex & Merged Query) Tests...");

  // 1. Empty / literal / path-like strings stay literal
  assert.equal(compileTabSearchMatcher("").mode, "empty");
  assert.equal(compileTabSearchMatcher("github.com").mode, "literal");
  assert.equal(compileTabSearchMatcher("/issues/123").mode, "literal");
  assert.equal(compileTabSearchMatcher("//").mode, "literal");
  assert.equal(compileTabSearchMatcher("//i").mode, "literal");
  assert.equal(compileTabSearchMatcher("/issues/123").matches(TABS[3].title, TABS[3].url), true);

  // 2. Regex literals match case-insensitively by default (even without `i` flag)
  const rx = compileTabSearchMatcher("/github\\.com|right\\.com\\.cn/");
  assert.equal(rx.mode, "regex");
  assert.equal(rx.error, null);
  assert.equal(rx.matches("OPENWRT", "https://GITHUB.COM/a"), true);
  assert.equal(rx.matches("Other", "https://reddit.com/a"), false);

  // 3. Invalid & unsafe regexes fail closed with clear error codes
  const invalid = compileTabSearchMatcher("/[abc/");
  assert.equal(invalid.error, "invalid");
  assert.equal(invalid.matches("abc", "https://abc.test"), false);
  assert.equal(getTabSearchErrorMessage(invalid.error), "正则语法无效");

  const unsafe = compileTabSearchMatcher("/(a+)+$/");
  assert.equal(unsafe.error, "unsafe");
  assert.equal(unsafe.matches("aaaaa", "https://a.test"), false);
  assert.equal(getTabSearchErrorMessage(unsafe.error), "正则风险过高");

  const tooLong = compileTabSearchMatcher(`/${"a".repeat(201)}/i`);
  assert.equal(tooLong.error, "unsafe");
  assert.equal(tooLong.matches("a".repeat(250), "https://a.test"), false);

  // Slash inside keyword remains searchable when merged
  const slashMerged = buildMergedSearchRegexQuery(["r/runtoJapan", "github.com"]);
  assert.equal(compileTabSearchMatcher(slashMerged).error, null);
  assert.equal(TABS.filter(buildTreeFilterPredicate(slashMerged)).length, 2);

  // 4. Merged regex query dedupes, drops subsumed longer terms, and escapes regex metacharacters
  assert.equal(
    buildMergedSearchRegexQuery(["right.com.cn", "github.com", "GitHub", "OpenWrt", "  ", ""]),
    "/GitHub|OpenWrt|right\\.com\\.cn/i",
    "subsumes github.com under GitHub, preserves display casing, and escapes dots"
  );
  assert.equal(buildMergedSearchRegexQuery(["GitHub", "github.com"]), "GitHub", "single surviving term skips regex wrapper");
  assert.equal(buildMergedSearchRegexQuery(["  ", ""]), "");

  // 5. Integrated with list predicate, board matcher, and board search overlay
  const merged = buildMergedSearchRegexQuery(["right.com.cn", "github.com", "OpenWrt"]);
  const listPred = buildTreeFilterPredicate(merged);
  assert.equal(TABS.filter(listPred).length, 2);

  const boardMatcher = buildBoardTabMatcher(
    { query: merged },
    { rules: [], eligibility: {}, aiTabTags: {}, duplicateUrls: new Set() }
  );
  assert.equal(TABS.filter(boardMatcher).length, 2);

  const boardSearch = searchBoardTabs(TABS, merged, [
    { id: "dev", name: "开发" },
    { id: "life", name: "生活" },
  ]);
  assert.equal(boardSearch.error, null);
  assert.equal(boardSearch.total, 2);

  const badBoardSearch = searchBoardTabs(TABS, "/[unclosed/", [{ id: "dev", name: "开发" }]);
  assert.equal(badBoardSearch.error, "invalid");
  assert.equal(badBoardSearch.total, 0);

  console.log("Tab Search Tests Completed: all assertions passed.");
  return true;
}
