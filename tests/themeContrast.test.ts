import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  THEME_DEFINITIONS,
  getContrastFg,
  getContrastRatio,
} from "../src/constants/themes";

/* -------------------------------------------------------------------------- */
/* Independent WCAG 2.x contrast reference (spec-derived, not imported)       */
/* -------------------------------------------------------------------------- */

function parseHex(hex: string): [number, number, number] {
  const value = hex.trim().toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(value)) {
    throw new Error(`Expected #rrggbb color, got ${hex}`);
  }
  return [
    parseInt(value.slice(1, 3), 16),
    parseInt(value.slice(3, 5), 16),
    parseInt(value.slice(5, 7), 16),
  ];
}

function channelToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return 0.2126 * channelToLinear(r) + 0.7152 * channelToLinear(g) + 0.0722 * channelToLinear(b);
}

function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function mixSrgb(foreground: string, background: string, foregroundRatio: number): string {
  const fg = parseHex(foreground);
  const bg = parseHex(background);
  const channels = fg.map((value, index) =>
    Math.round(value * foregroundRatio + bg[index] * (1 - foregroundRatio))
  );
  return "#" + channels.map((value) => value.toString(16).padStart(2, "0")).join("");
}

/* -------------------------------------------------------------------------- */
/* Minimal CSS custom-property extraction from globals.css                    */
/* -------------------------------------------------------------------------- */

interface CssRule {
  selector: string;
  vars: Record<string, string>;
}

function normalizeSelector(selector: string): string {
  return selector.replace(/\s+/g, " ").trim();
}

function parseCssRules(css: string): CssRule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = rulePattern.exec(withoutComments)) !== null) {
    const selector = normalizeSelector(match[1]);
    const body = match[2];
    const vars: Record<string, string> = {};
    const varPattern = /(--[\w-]+)\s*:\s*([^;]+);/g;
    let varMatch: RegExpExecArray | null;
    while ((varMatch = varPattern.exec(body)) !== null) {
      vars[varMatch[1]] = varMatch[2].trim();
    }
    if (Object.keys(vars).length > 0) {
      rules.push({ selector, vars });
    }
  }
  return rules;
}

function resolveVar(vars: Record<string, string>, raw: string): string {
  let value = raw.trim();
  for (let depth = 0; depth < 8; depth++) {
    const match = value.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)$/);
    if (!match) return value;
    const [, name, fallback] = match;
    const next = vars[name];
    if (next === undefined) {
      if (fallback === undefined) throw new Error(`Unresolved CSS var ${name}`);
      value = fallback.trim();
      continue;
    }
    value = next;
  }
  return value;
}

function readCss(): string {
  return fs.readFileSync(path.resolve(process.cwd(), "src/app/globals.css"), "utf8");
}

const WCAG_AA_TEXT = 4.5;

export function runThemeContrastTests(): boolean {
  console.log("▶ Running Theme Contrast (WCAG AA) Tests...");
  let passed = 0;
  let failed = 0;

  function check(fn: () => void, desc: string) {
    try {
      fn();
      console.log(`  ✅ PASS: ${desc}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ FAIL: ${desc}`);
      console.error(`     ${(err as Error).message}`);
      failed++;
    }
  }

  // Reference sanity: known WCAG contrast values.
  check(() => {
    assert.ok(Math.abs(contrastRatio("#000000", "#ffffff") - 21) < 0.01);
    assert.ok(Math.abs(contrastRatio("#767676", "#ffffff") - 4.54) < 0.02);
    assert.ok(Math.abs(contrastRatio("#e93d82", "#ffffff") - 3.85) < 0.02);
    assert.ok(Math.abs(contrastRatio("#8da101", "#ffffff") - 2.9) < 0.02);
  }, "test contrast reference matches published WCAG values");

  // src getContrastRatio agrees with published WCAG reference values.
  check(() => {
    assert.ok(Math.abs(getContrastRatio("#000000", "#ffffff") - 21) < 0.01);
    assert.ok(Math.abs(getContrastRatio("#767676", "#ffffff") - 4.54) < 0.02);
    assert.ok(Math.abs(getContrastRatio("#e93d82", "#ffffff") - 3.85) < 0.02);
    assert.ok(Math.abs(getContrastRatio("#ffffff", "#e93d82") - 3.85) < 0.02);
    assert.ok(Math.abs(getContrastRatio("#8da101", "#ffffff") - 2.9) < 0.02);
  }, "getContrastRatio matches WCAG reference values");

  // A11Y(1): getContrastFg picks the foreground with the higher measured contrast.
  check(() => {
    assert.equal(getContrastFg("#e93d82"), "#000000");
    assert.equal(getContrastFg("#8da101"), "#000000");
    assert.equal(getContrastFg("#a7c080"), "#000000");
    assert.equal(getContrastFg("#8839ef"), "#ffffff");
    assert.equal(getContrastFg("#000000"), "#ffffff");
    assert.equal(getContrastFg("#ffffff"), "#000000");
    const probes = [
      "#e93d82", "#0090ff", "#8e4ec6", "#30a46c", "#12a594", "#d6409f",
      "#8da101", "#7b8f12", "#a7c080", "#8839ef", "#d20f39", "#fe640b",
      "#df8e1d", "#40a02b", "#179299", "#04a5e5", "#5e81ac", "#88c0d0",
      "#767676", "#777777", "#b8b8b8", "#555555", "#c0c0c0", "#404040",
    ];
    for (const probe of probes) {
      const fg = getContrastFg(probe);
      assert.ok(fg === "#ffffff" || fg === "#000000", `unexpected fg ${fg}`);
      const chosen = contrastRatio(probe, fg);
      const other = contrastRatio(probe, fg === "#ffffff" ? "#000000" : "#ffffff");
      assert.ok(chosen >= other - 1e-9, `${probe}: chose lower-contrast fg ${fg}`);
      assert.ok(chosen >= WCAG_AA_TEXT, `${probe}: best fg contrast is ${chosen.toFixed(2)}:1`);
    }
  }, "getContrastFg returns the higher-contrast white/black foreground meeting AA");

  const css = readCss();
  const rules = parseCssRules(css);
  const themeBlocks = new Map<string, Record<string, string>>();
  for (const rule of rules) {
    const selector = rule.selector;
    const plain = selector.match(/^(?::root,\s*)?(?::root)?\[data-theme="([^"]+)"\]$/);
    const combined = selector.match(/^:root,\s*\[data-theme="([^"]+)"\]$/);
    const id = plain?.[1] || combined?.[1];
    if (id) {
      themeBlocks.set(id, { ...(themeBlocks.get(id) || {}), ...rule.vars });
    }
  }

  const resolveTheme = (id: string, name: string): string => {
    const vars = themeBlocks.get(id);
    if (!vars) throw new Error(`Missing theme block for ${id}`);
    if (vars[name] === undefined) throw new Error(`Theme ${id} missing ${name}`);
    return resolveVar(vars, vars[name]);
  };

  const resolveThemeValue = (id: string, rawValue: string): string => {
    const vars = themeBlocks.get(id);
    if (!vars) throw new Error(`Missing theme block for ${id}`);
    return resolveVar(vars, rawValue);
  };

  check(() => {
    assert.equal(themeBlocks.size >= THEME_DEFINITIONS.length, true);
    for (const theme of THEME_DEFINITIONS) {
      assert.ok(themeBlocks.has(theme.id), `theme block missing for ${theme.id}`);
    }
  }, "globals.css defines a token block for every built-in theme");

  // A11Y(1): accent foreground on solid accent surfaces meets AA for every built-in theme.
  check(() => {
    for (const theme of THEME_DEFINITIONS) {
      const solid = resolveTheme(theme.id, "--accent-solid");
      let fg: string;
      if (theme.id.startsWith("park-")) {
        // Default Park accent is crimson, resolved through the flavor preset rule.
        const presetRule = rules.find(
          (rule) =>
            rule.selector === `:root[data-theme="${theme.id}"][data-accent="crimson"]` &&
            rule.vars["--theme-accent-fg"]
        );
        assert.ok(presetRule, `missing park crimson preset rule for ${theme.id}`);
        fg = resolveThemeValue(theme.id, presetRule!.vars["--theme-accent-fg"]);
      } else {
        fg = resolveTheme(theme.id, "--accent-fg");
      }
      const ratio = contrastRatio(solid, fg);
      assert.ok(
        ratio >= WCAG_AA_TEXT,
        `${theme.id} accent fg ${fg} on ${solid} is ${ratio.toFixed(2)}:1 (need ${WCAG_AA_TEXT}:1)`
      );
    }
  }, "every built-in theme accent foreground meets 4.5:1 on accent-solid");

  // Park accent presets: solid accent + --theme-accent-fg pairs.
  check(() => {
    for (const flavor of ["light", "dark"]) {
      const themeId = `park-${flavor}`;
      const vars = themeBlocks.get(themeId);
      assert.ok(vars, `${themeId} block missing`);
      for (const preset of ["crimson", "blue", "purple", "green", "teal", "pink", "mono"]) {
        const solid = resolveVar(vars!, vars![`--acc-${preset}`]);
        const presetRule = rules.find(
          (rule) =>
            rule.selector === `:root[data-theme="${themeId}"][data-accent="${preset}"]` &&
            rule.vars["--theme-accent-fg"]
        );
        assert.ok(presetRule, `${themeId} accent preset ${preset} missing --theme-accent-fg`);
        const fg = resolveVar(vars!, presetRule!.vars["--theme-accent-fg"]);
        const ratio = contrastRatio(solid, fg);
        assert.ok(
          ratio >= WCAG_AA_TEXT,
          `${themeId} accent ${preset}: fg ${fg} on ${solid} is ${ratio.toFixed(2)}:1`
        );
      }
    }
  }, "Park accent presets keep readable foregrounds in light and dark");

  // Nord Frost accent presets.
  check(() => {
    const vars = themeBlocks.get("nord-dark");
    assert.ok(vars, "nord-dark block missing");
    const frostRules: Record<string, string> = {};
    for (const rule of rules) {
      if (rule.selector === ':root[data-theme^="nord-"]') {
        Object.assign(frostRules, rule.vars);
      }
    }
    for (const name of ["frost-7", "frost-8", "frost-9", "frost-10"]) {
      const solid = resolveVar(vars!, frostRules[`--acc-${name}`] || "");
      const fg = resolveVar(vars!, frostRules[`--acc-${name}-fg`] || "");
      const ratio = contrastRatio(solid, fg);
      assert.ok(
        ratio >= WCAG_AA_TEXT,
        `nord ${name}: fg ${fg} on ${solid} is ${ratio.toFixed(2)}:1`
      );
    }
  }, "Nord Frost accent presets keep readable foregrounds");

  // Catppuccin default (mauve) accent foreground in every flavor.
  check(() => {
    const ctpFgRule = (flavor: string) =>
      rules.find(
        (rule) =>
          rule.selector.includes(`[data-theme="catppuccin-${flavor}"]`) &&
          !rule.selector.includes("data-accent") &&
          rule.vars["--ctp-accent-fg"]
      );
    const latteMauveFgRule = rules.find(
      (rule) =>
        rule.selector.includes('[data-theme="catppuccin-latte"][data-accent="mauve"]') &&
        rule.vars["--ctp-accent-fg"]
    );
    for (const flavor of ["latte", "frappe", "macchiato", "mocha"]) {
      const vars = themeBlocks.get(`catppuccin-${flavor}`);
      assert.ok(vars, `catppuccin-${flavor} block missing`);
      const solid = resolveVar(vars!, vars!["--ctp-mauve"]);
      const fgRule = ctpFgRule(flavor);
      let fgRaw = fgRule?.vars["--ctp-accent-fg"] || vars!["--ctp-accent-fg"];
      if (flavor === "latte" && latteMauveFgRule) {
        fgRaw = latteMauveFgRule.vars["--ctp-accent-fg"];
      }
      assert.ok(fgRaw, `catppuccin-${flavor} missing --ctp-accent-fg`);
      const fg = resolveVar(vars!, fgRaw!);
      const ratio = contrastRatio(solid, fg);
      assert.ok(
        ratio >= WCAG_AA_TEXT,
        `catppuccin-${flavor} default accent: fg ${fg} on ${solid} is ${ratio.toFixed(2)}:1`
      );
    }
  }, "Catppuccin default accent foreground meets 4.5:1 in every flavor");

  // A11Y(1): muted text and semantic colors meet AA on card/surface/subtle backgrounds.
  check(() => {
    for (const theme of THEME_DEFINITIONS) {
      const id = theme.id;
      const card = resolveTheme(id, "--bg-card");
      const surface = resolveTheme(id, "--bg-surface");
      const canvas = resolveTheme(id, "--bg-canvas");
      const primary = resolveTheme(id, "--bg-primary");
      const textMain = resolveTheme(id, "--text-main");
      const muted = resolveTheme(id, "--text-muted");
      const subtle = mixSrgb(textMain, card, 0.05);

      for (const [label, bg] of [
        ["bg-card", card],
        ["bg-surface", surface],
        ["bg-canvas", canvas],
        ["bg-primary", primary],
        ["bg-subtle", subtle],
      ] as const) {
        const ratio = contrastRatio(muted, bg);
        assert.ok(
          ratio >= WCAG_AA_TEXT,
          `${id} text-muted ${muted} on ${label} ${bg} is ${ratio.toFixed(2)}:1`
        );
      }

      for (const semantic of ["danger", "warning", "success"]) {
        const color = resolveTheme(id, `--${semantic}`);
        const semanticSubtle = mixSrgb(color, card, 0.12);
        for (const [label, bg] of [
          ["bg-card", card],
          ["bg-surface", surface],
          [`${semantic}-subtle`, semanticSubtle],
        ] as const) {
          const ratio = contrastRatio(color, bg);
          assert.ok(
            ratio >= WCAG_AA_TEXT,
            `${id} --${semantic} ${color} on ${label} ${bg} is ${ratio.toFixed(2)}:1`
          );
        }
      }
    }
  }, "muted text and danger/warning/success tokens meet AA on theme surfaces");

  // A11Y(2): dedicated danger button foreground token readable on danger + hover.
  check(() => {
    for (const theme of THEME_DEFINITIONS) {
      const danger = resolveTheme(theme.id, "--danger");
      const dangerHover = resolveTheme(theme.id, "--danger-hover");
      const dangerFg = resolveTheme(theme.id, "--danger-fg");
      for (const [label, bg] of [
        ["--danger", danger],
        ["--danger-hover", dangerHover],
      ] as const) {
        const ratio = contrastRatio(dangerFg, bg);
        assert.ok(
          ratio >= WCAG_AA_TEXT,
          `${theme.id} --danger-fg ${dangerFg} on ${label} ${bg} is ${ratio.toFixed(2)}:1`
        );
      }
    }
  }, "every theme defines a --danger-fg meeting AA on danger and danger-hover");

  // A11Y(2): no inline white foreground overrides theme tokens on buttons/badges.
  check(() => {
    const componentsRoot = path.resolve(process.cwd(), "src/components");
    const allowed = new Set(["settings/SettingsPage.tsx"]); // decorative icon on multi-color gradient swatch
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith(".tsx")) {
          const relative = path.relative(componentsRoot, full).split(path.sep).join("/");
          if (allowed.has(relative)) continue;
          const source = fs.readFileSync(full, "utf8");
          const lines = source.split(/\r?\n/);
          lines.forEach((line, index) => {
            if (/color\s*:\s*["']#fff(?:fff)?["']/i.test(line)) {
              offenders.push(`${relative}:${index + 1}: ${line.trim()}`);
            }
          });
        }
      }
    };
    walk(componentsRoot);
    assert.deepEqual(offenders, [], `inline white text found:\n${offenders.join("\n")}`);
  }, "no inline white color overrides remain in component styles");

  check(() => {
    const feedbackSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/ui/FeedbackHost.tsx"),
      "utf8"
    );
    assert.ok(
      feedbackSource.includes("var(--danger-fg)"),
      "destructive confirm button should use --danger-fg token"
    );
  }, "destructive confirm button uses the --danger-fg token");

  check(() => {
    const softFamilies = ["everforest-", "nord-", "catppuccin-"];
    const offenders: string[] = [];
    for (const [themeId, vars] of themeBlocks.entries()) {
      if (!softFamilies.some((prefix) => themeId.startsWith(prefix))) continue;
      for (const token of ["--accent-fg", "--danger-fg"] as const) {
        const val = (vars[token] || "").trim().toLowerCase();
        if (/^#(?:fff|ffffff|000|000000)$/.test(val)) {
          offenders.push(`${themeId} ${token}: ${val}`);
        }
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `soft palettes should not use pure black/white foreground tokens:\n${offenders.join("\n")}`
    );
  }, "everforest, nord, and catppuccin palettes avoid pure #fff/#000 foreground tokens");

  console.log(`Theme Contrast Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
