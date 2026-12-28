export type AppTheme =
  | "park-light"
  | "park-dark"
  | "everforest-light-hard"
  | "everforest-light"
  | "everforest-light-soft"
  | "everforest-dark-hard"
  | "everforest-dark"
  | "everforest-dark-soft"
  | "catppuccin-latte"
  | "catppuccin-frappe"
  | "catppuccin-macchiato"
  | "catppuccin-mocha"
  | "nord-snow-storm"
  | "nord-dark"
  | "quantum-rose-light"
  | "quantum-rose-dark"
  | "pastel-dreams-light"
  | "pastel-dreams-dark";

export interface ThemeDefinition {
  id: AppTheme;
  name: string;
  isLight: boolean;
  previewDot: string;
  colors: string[];
}

export interface ThemeVariantOption {
  id: AppTheme;
  label: string;
  isLight: boolean;
  colors: string[];
}

export interface ThemeFamily {
  id: string;
  name: string;
  subtitle: string;
  variants: ThemeVariantOption[];
}

export const THEME_DEFINITIONS: ThemeDefinition[] = [
  {
    id: "park-light",
    name: "Park Light",
    isLight: true,
    previewDot: "#e93d82",
    colors: ["#fcfcfc", "#f0f0f0", "#e93d82", "#cb1d63"],
  },
  {
    id: "park-dark",
    name: "Park Dark",
    isLight: false,
    previewDot: "#e93d82",
    colors: ["#111111", "#202020", "#e93d82", "#ff92ad"],
  },
  {
    id: "everforest-light-hard",
    name: "Everforest Light Hard",
    isLight: true,
    previewDot: "#8da101",
    colors: ["#fffbef", "#f2efdf", "#8da101", "#5c6a72"],
  },
  {
    id: "everforest-light",
    name: "Everforest Light Medium",
    isLight: true,
    previewDot: "#8da101",
    colors: ["#fdf6e3", "#efebd4", "#8da101", "#5c6a72"],
  },
  {
    id: "everforest-light-soft",
    name: "Everforest Light Soft",
    isLight: true,
    previewDot: "#8da101",
    colors: ["#f3ead3", "#e5dfc5", "#8da101", "#5c6a72"],
  },
  {
    id: "everforest-dark-hard",
    name: "Everforest Dark Hard",
    isLight: false,
    previewDot: "#a7c080",
    colors: ["#1e2326", "#272e33", "#a7c080", "#d3c6aa"],
  },
  {
    id: "everforest-dark",
    name: "Everforest Dark Medium",
    isLight: false,
    previewDot: "#a7c080",
    colors: ["#232a2e", "#2d353b", "#a7c080", "#d3c6aa"],
  },
  {
    id: "everforest-dark-soft",
    name: "Everforest Dark Soft",
    isLight: false,
    previewDot: "#a7c080",
    colors: ["#293136", "#333c43", "#a7c080", "#d3c6aa"],
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    isLight: true,
    previewDot: "#8839ef",
    colors: ["#eff1f5", "#e6e9ef", "#8839ef", "#4c4f69"],
  },
  {
    id: "catppuccin-frappe",
    name: "Catppuccin Frappé",
    isLight: false,
    previewDot: "#ca9ee6",
    colors: ["#292c3c", "#383c50", "#ca9ee6", "#c6d0f5"],
  },
  {
    id: "catppuccin-macchiato",
    name: "Catppuccin Macchiato",
    isLight: false,
    previewDot: "#c6a0f6",
    colors: ["#1e2030", "#2d3147", "#c6a0f6", "#cad3f5"],
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    isLight: false,
    previewDot: "#cba6f7",
    colors: ["#11111b", "#222234", "#cba6f7", "#cdd6f4"],
  },
  {
    id: "nord-snow-storm",
    name: "Nord Snow Storm",
    isLight: true,
    previewDot: "#5e81ac",
    colors: ["#d8dee9", "#eceff4", "#5e81ac", "#2e3440"],
  },
  {
    id: "nord-dark",
    name: "Nord Polar Night",
    isLight: false,
    previewDot: "#88c0d0",
    colors: ["#2e3440", "#3b4252", "#88c0d0", "#eceff4"],
  },
  {
    id: "quantum-rose-light",
    name: "Quantum Rose Light",
    isLight: true,
    previewDot: "#e6067a",
    colors: ["#fff0f8", "#fff7fc", "#e6067a", "#91185c"],
  },
  {
    id: "quantum-rose-dark",
    name: "Quantum Rose Dark",
    isLight: false,
    previewDot: "#ff6bef",
    colors: ["#1a0922", "#2a1435", "#ff6bef", "#ffb3ff"],
  },
  {
    id: "pastel-dreams-light",
    name: "Pastel Dreams Light",
    isLight: true,
    previewDot: "#a78bfa",
    colors: ["#f7f3f9", "#ffffff", "#a78bfa", "#374151"],
  },
  {
    id: "pastel-dreams-dark",
    name: "Pastel Dreams Dark",
    isLight: false,
    previewDot: "#c0aafd",
    colors: ["#1c1917", "#2d2535", "#c0aafd", "#e0e7ff"],
  },
];

export const THEME_FAMILIES: ThemeFamily[] = [
  {
    id: "park",
    name: "Default",
    subtitle: "Light / Dark",
    variants: [
      { id: "park-light", label: "Light", isLight: true, colors: ["#fcfcfc", "#f0f0f0", "#e93d82", "#cb1d63"] },
      { id: "park-dark", label: "Dark", isLight: false, colors: ["#111111", "#202020", "#e93d82", "#ff92ad"] },
    ],
  },
  {
    id: "everforest",
    name: "Everforest",
    subtitle: "Hard / Medium / Soft · Light & Dark",
    variants: [
      { id: "everforest-light-hard", label: "Light Hard", isLight: true, colors: ["#fffbef", "#f2efdf", "#8da101", "#5c6a72"] },
      { id: "everforest-light", label: "Light Medium", isLight: true, colors: ["#fdf6e3", "#efebd4", "#8da101", "#5c6a72"] },
      { id: "everforest-light-soft", label: "Light Soft", isLight: true, colors: ["#f3ead3", "#e5dfc5", "#8da101", "#5c6a72"] },
      { id: "everforest-dark-hard", label: "Dark Hard", isLight: false, colors: ["#1e2326", "#272e33", "#a7c080", "#d3c6aa"] },
      { id: "everforest-dark", label: "Dark Medium", isLight: false, colors: ["#232a2e", "#2d353b", "#a7c080", "#d3c6aa"] },
      { id: "everforest-dark-soft", label: "Dark Soft", isLight: false, colors: ["#293136", "#333c43", "#a7c080", "#d3c6aa"] },
    ],
  },
  {
    id: "catppuccin",
    name: "Catppuccin",
    subtitle: "Latte / Frappé / Macchiato / Mocha",
    variants: [
      { id: "catppuccin-latte", label: "Latte", isLight: true, colors: ["#eff1f5", "#e6e9ef", "#8839ef", "#4c4f69"] },
      { id: "catppuccin-frappe", label: "Frappé", isLight: false, colors: ["#292c3c", "#383c50", "#ca9ee6", "#c6d0f5"] },
      { id: "catppuccin-macchiato", label: "Macchiato", isLight: false, colors: ["#1e2030", "#2d3147", "#c6a0f6", "#cad3f5"] },
      { id: "catppuccin-mocha", label: "Mocha", isLight: false, colors: ["#11111b", "#222234", "#cba6f7", "#cdd6f4"] },
    ],
  },
  {
    id: "nord",
    name: "Nord",
    subtitle: "Snow Storm / Polar Night",
    variants: [
      { id: "nord-snow-storm", label: "Snow Storm", isLight: true, colors: ["#d8dee9", "#eceff4", "#5e81ac", "#2e3440"] },
      { id: "nord-dark", label: "Polar Night", isLight: false, colors: ["#2e3440", "#3b4252", "#88c0d0", "#eceff4"] },
    ],
  },
  {
    id: "quantum-rose",
    name: "Quantum Rose",
    subtitle: "Light / Dark",
    variants: [
      { id: "quantum-rose-light", label: "Light", isLight: true, colors: ["#fff0f8", "#fff7fc", "#e6067a", "#91185c"] },
      { id: "quantum-rose-dark", label: "Dark", isLight: false, colors: ["#1a0922", "#2a1435", "#ff6bef", "#ffb3ff"] },
    ],
  },
  {
    id: "pastel-dreams",
    name: "Pastel Dreams",
    subtitle: "Light / Dark",
    variants: [
      { id: "pastel-dreams-light", label: "Light", isLight: true, colors: ["#f7f3f9", "#ffffff", "#a78bfa", "#374151"] },
      { id: "pastel-dreams-dark", label: "Dark", isLight: false, colors: ["#1c1917", "#2d2535", "#c0aafd", "#e0e7ff"] },
    ],
  },
];

const VALID_THEME_SET = new Set<string>(THEME_DEFINITIONS.map((t) => t.id));

const LEGACY_THEME_MAP: Record<string, AppTheme> = {
  "amber-paper": "everforest-light",
  "rose-pine-dawn": "catppuccin-latte",
  "tokyo-night": "nord-dark",
  midnight: "park-dark",
  "matcha-latte": "everforest-light",
  "emerald-obsidian": "everforest-dark",
};

export function normalizeAppTheme(themeId?: string | null): AppTheme {
  if (!themeId) return "park-light";
  if (VALID_THEME_SET.has(themeId)) return themeId as AppTheme;
  if (LEGACY_THEME_MAP[themeId]) return LEGACY_THEME_MAP[themeId];
  return "park-light";
}

const LIGHT_THEME_SET = new Set<AppTheme>(
  THEME_DEFINITIONS.filter((t) => t.isLight).map((t) => t.id)
);

export function isLightTheme(themeId?: AppTheme | string): boolean {
  const normalized = normalizeAppTheme(themeId);
  return LIGHT_THEME_SET.has(normalized);
}

export function getThemeFamilyByThemeId(themeId?: AppTheme | string): ThemeFamily {
  const normalized = normalizeAppTheme(themeId);
  return (
    THEME_FAMILIES.find((f) => f.variants.some((v) => v.id === normalized)) ||
    THEME_FAMILIES[0]
  );
}

export type ThemeFamilyVariants = Record<string, AppTheme>;

/**
 * 清洗并规范化各主题家族记忆的最后一次变体选择
 */
export function normalizeThemeFamilyVariants(
  raw?: Record<string, unknown> | null,
  currentTheme?: AppTheme | string
): ThemeFamilyVariants {
  const next: ThemeFamilyVariants = {};
  if (raw && typeof raw === "object") {
    for (const family of THEME_FAMILIES) {
      const candidate = raw[family.id];
      if (typeof candidate !== "string") continue;
      const normalized = normalizeAppTheme(candidate);
      if (family.variants.some((v) => v.id === normalized)) {
        next[family.id] = normalized;
      }
    }
  }
  if (currentTheme) {
    const activeNormalized = normalizeAppTheme(currentTheme);
    const activeFamily = getThemeFamilyByThemeId(activeNormalized);
    next[activeFamily.id] = activeNormalized;
  }
  return next;
}

/**
 * 切换主题家族时优先恢复该家族上次选中的变体，未记录时尽量保持当前明暗极性
 */
export function resolveThemeFamilyVariant(
  familyId: string,
  remembered?: ThemeFamilyVariants,
  currentTheme?: AppTheme | string
): AppTheme {
  const family = THEME_FAMILIES.find((f) => f.id === familyId) || THEME_FAMILIES[0];
  const saved = remembered?.[family.id];
  if (saved && family.variants.some((v) => v.id === saved)) {
    return saved;
  }
  if (currentTheme) {
    const preferLight = isLightTheme(currentTheme);
    const samePolarity = family.variants.find((v) => v.isLight === preferLight);
    if (samePolarity) return samePolarity.id;
  }
  return family.variants[0].id;
}

/* -------------------------------------------------------------------------- */
/* Catppuccin accent customization                                            */
/* -------------------------------------------------------------------------- */

export type CatppuccinFlavor = "latte" | "frappe" | "macchiato" | "mocha";

export type CatppuccinAccentName =
  | "rosewater"
  | "flamingo"
  | "pink"
  | "mauve"
  | "red"
  | "maroon"
  | "peach"
  | "yellow"
  | "green"
  | "teal"
  | "sky"
  | "sapphire"
  | "blue"
  | "lavender";

/** Official Catppuccin accent palette, resolved per flavor. */
export const CATPPUCCIN_ACCENTS: Record<
  CatppuccinFlavor,
  Record<CatppuccinAccentName, string>
> = {
  latte: {
    rosewater: "#dc8a78",
    flamingo: "#dd7878",
    pink: "#ea76cb",
    mauve: "#8839ef",
    red: "#d20f39",
    maroon: "#e64553",
    peach: "#fe640b",
    yellow: "#df8e1d",
    green: "#40a02b",
    teal: "#179299",
    sky: "#04a5e5",
    sapphire: "#209fb5",
    blue: "#1e66f5",
    lavender: "#7287fd",
  },
  frappe: {
    rosewater: "#f2d5cf",
    flamingo: "#eebebe",
    pink: "#f4b8e4",
    mauve: "#ca9ee6",
    red: "#e78284",
    maroon: "#ea999c",
    peach: "#ef9f76",
    yellow: "#e5c890",
    green: "#a6d189",
    teal: "#81c8be",
    sky: "#99d1db",
    sapphire: "#85c1dc",
    blue: "#8caaee",
    lavender: "#babbf1",
  },
  macchiato: {
    rosewater: "#f4dbd6",
    flamingo: "#f0c6c6",
    pink: "#f5bde6",
    mauve: "#c6a0f6",
    red: "#ed8796",
    maroon: "#ee99a0",
    peach: "#f5a97f",
    yellow: "#eed49f",
    green: "#a6da95",
    teal: "#8bd5ca",
    sky: "#91d7e3",
    sapphire: "#7dc4e4",
    blue: "#8aadf4",
    lavender: "#b7bdf8",
  },
  mocha: {
    rosewater: "#f5e0dc",
    flamingo: "#f2cdcd",
    pink: "#f5c2e7",
    mauve: "#cba6f7",
    red: "#f38ba8",
    maroon: "#eba0ac",
    peach: "#fab387",
    yellow: "#f9e2af",
    green: "#a6e3a1",
    teal: "#94e2d5",
    sky: "#89dceb",
    sapphire: "#74c7ec",
    blue: "#89b4fa",
    lavender: "#b4befe",
  },
};

export const DEFAULT_CATPPUCCIN_ACCENT: CatppuccinAccentName = "mauve";

export const CATPPUCCIN_ACCENT_LIST: {
  name: CatppuccinAccentName;
  label: string;
}[] = [
  { name: "rosewater", label: "Rosewater" },
  { name: "flamingo", label: "Flamingo" },
  { name: "pink", label: "Pink" },
  { name: "mauve", label: "Mauve" },
  { name: "red", label: "Red" },
  { name: "maroon", label: "Maroon" },
  { name: "peach", label: "Peach" },
  { name: "yellow", label: "Yellow" },
  { name: "green", label: "Green" },
  { name: "teal", label: "Teal" },
  { name: "sky", label: "Sky" },
  { name: "sapphire", label: "Sapphire" },
  { name: "blue", label: "Blue" },
  { name: "lavender", label: "Lavender" },
];

const CATPPUCCIN_ACCENT_SET = new Set<string>(
  CATPPUCCIN_ACCENT_LIST.map((a) => a.name)
);

export function normalizeCatppuccinAccent(
  value?: string | null
): CatppuccinAccentName {
  return value && CATPPUCCIN_ACCENT_SET.has(value)
    ? (value as CatppuccinAccentName)
    : DEFAULT_CATPPUCCIN_ACCENT;
}

export function getCatppuccinFlavor(
  themeId?: AppTheme | string | null
): CatppuccinFlavor | null {
  const normalized = normalizeAppTheme(themeId);
  if (!normalized.startsWith("catppuccin-")) return null;
  return normalized.slice("catppuccin-".length) as CatppuccinFlavor;
}

export function getCatppuccinAccentHex(
  themeId?: AppTheme | string | null,
  accent: CatppuccinAccentName = DEFAULT_CATPPUCCIN_ACCENT
): string | null {
  const flavor = getCatppuccinFlavor(themeId);
  return flavor ? CATPPUCCIN_ACCENTS[flavor][accent] : null;
}

/* -------------------------------------------------------------------------- */
/* Park / Nord accent customization                                           */
/* -------------------------------------------------------------------------- */

export type ParkAccentName =
  | "crimson"
  | "blue"
  | "purple"
  | "green"
  | "teal"
  | "pink"
  | "mono"
  | "custom";

export const DEFAULT_PARK_ACCENT: ParkAccentName = "crimson";

export const PARK_ACCENT_LIST: { name: ParkAccentName; label: string }[] = [
  { name: "crimson", label: "Crimson" },
  { name: "blue", label: "Blue" },
  { name: "purple", label: "Purple" },
  { name: "green", label: "Green" },
  { name: "teal", label: "Teal" },
  { name: "pink", label: "Pink" },
  { name: "mono", label: "Mono" },
  { name: "custom", label: "Custom" },
];

export const DEFAULT_PARK_CUSTOM_ACCENT = "#e93d82";

/** Parse a hex color string (#rgb or #rrggbb) into lowercase #rrggbb, or null if invalid. */
export function parseParkCustomAccent(value?: string | null): string | null {
  if (!value) return null;
  const v = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(v)) {
    return ("#" + v[1] + v[1] + v[2] + v[2] + v[3] + v[3]).toLowerCase();
  }
  return null;
}

/** Validate a hex color string (#rgb or #rrggbb). */
export function normalizeParkCustomAccent(value?: string | null): string {
  return parseParkCustomAccent(value) ?? DEFAULT_PARK_CUSTOM_ACCENT;
}

/** Mix two hex colors: `a` at `ratio` (0–1) blended with `b`. */
export function mixHex(a: string, b: string, ratio: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  const mixed = pa.map((v, i) => Math.round(v * ratio + pb[i] * (1 - ratio)));
  return "#" + mixed.map((v) => v.toString(16).padStart(2, "0")).join("");
}

function parseHexChannels(hex: string): [number, number, number] {
  const value = hex.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(value)) {
    return [
      parseInt(value.slice(1, 3), 16),
      parseInt(value.slice(3, 5), 16),
      parseInt(value.slice(5, 7), 16),
    ];
  }
  if (/^#[0-9a-f]{3}$/.test(value)) {
    return [
      parseInt(value[1] + value[1], 16),
      parseInt(value[2] + value[2], 16),
      parseInt(value[3] + value[3], 16),
    ];
  }
  throw new Error(`Invalid hex color: ${hex}`);
}

/** WCAG 2.x relative luminance of a hex color. */
export function getRelativeLuminance(hex: string): number {
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = parseHexChannels(hex);
  return 0.2126 * lin(r / 255) + 0.7152 * lin(g / 255) + 0.0722 * lin(b / 255);
}

/** WCAG 2.x contrast ratio between two hex colors (1–21). */
export function getContrastRatio(a: string, b: string): number {
  const la = getRelativeLuminance(a);
  const lb = getRelativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Pick white or black foreground, whichever has the higher measured contrast.
 * Comparing measured ratios (instead of a luminance threshold) guarantees the
 * chosen foreground reaches WCAG AA for every background color.
 */
export function getContrastFg(hex: string): string {
  return getContrastRatio(hex, "#ffffff") >= getContrastRatio(hex, "#000000")
    ? "#ffffff"
    : "#000000";
}

/** Park uses slightly different tones for light vs dark. */
export const PARK_ACCENTS: Record<
  "light" | "dark",
  Record<Exclude<ParkAccentName, "custom">, string>
> = {
  light: {
    crimson: "#e93d82",
    blue: "#0090ff",
    purple: "#8e4ec6",
    green: "#30a46c",
    teal: "#12a594",
    pink: "#d6409f",
    mono: "#000000",
  },
  dark: {
    crimson: "#e93d82",
    blue: "#3e63dd",
    purple: "#9e6ade",
    green: "#30a46c",
    teal: "#12a594",
    pink: "#d6409f",
    mono: "#ffffff",
  },
};

export type NordFrostAccentName =
  | "default"
  | "frost-7"
  | "frost-8"
  | "frost-9"
  | "frost-10";

export type NordAuroraAccentName =
  | "none"
  | "aurora-red"
  | "aurora-orange"
  | "aurora-yellow"
  | "aurora-green"
  | "aurora-purple";

export type NordAccentName = NordFrostAccentName | Exclude<NordAuroraAccentName, "none">;

export const DEFAULT_NORD_FROST_ACCENT: NordFrostAccentName = "default";
export const DEFAULT_NORD_AURORA_ACCENT: NordAuroraAccentName = "none";

export interface NordAccentOption {
  name: Exclude<NordAccentName, "default">;
  label: string;
  hex: string;
  /** Text color for solid accent blocks (full-scope only). */
  fg: string;
  group: "frost" | "aurora";
}

/** Official Nord Frost (nord7–10) and Aurora (nord11–15) accents. */
export const NORD_ACCENT_OPTIONS: NordAccentOption[] = [
  { name: "frost-7", label: "Frost 7", hex: "#8fbcbb", fg: "#2e3440", group: "frost" },
  { name: "frost-8", label: "Frost 8", hex: "#88c0d0", fg: "#2e3440", group: "frost" },
  { name: "frost-9", label: "Frost 9", hex: "#81a1c1", fg: "#2e3440", group: "frost" },
  { name: "frost-10", label: "Frost 10", hex: "#45678f", fg: "#eceff4", group: "frost" },
  { name: "aurora-red", label: "Aurora Red", hex: "#bf616a", fg: "#eceff4", group: "aurora" },
  { name: "aurora-orange", label: "Aurora Orange", hex: "#d08770", fg: "#2e3440", group: "aurora" },
  { name: "aurora-yellow", label: "Aurora Yellow", hex: "#ebcb8b", fg: "#2e3440", group: "aurora" },
  { name: "aurora-green", label: "Aurora Green", hex: "#a3be8c", fg: "#2e3440", group: "aurora" },
  { name: "aurora-purple", label: "Aurora Purple", hex: "#b48ead", fg: "#2e3440", group: "aurora" },
];

export const NORD_ACCENT_GROUPS: {
  id: "frost" | "aurora";
  label: string;
  hint: string;
  accents: NordAccentOption[];
}[] = [
  {
    id: "frost",
    label: "Frost",
    hint: "完整强调色",
    accents: NORD_ACCENT_OPTIONS.filter((o) => o.group === "frost"),
  },
  {
    id: "aurora",
    label: "Aurora",
    hint: "仅文本 / 图标",
    accents: NORD_ACCENT_OPTIONS.filter((o) => o.group === "aurora"),
  },
];

const PARK_ACCENT_SET = new Set<string>(PARK_ACCENT_LIST.map((a) => a.name));
const NORD_FROST_SET = new Set<string>([
  "default",
  "frost-7",
  "frost-8",
  "frost-9",
  "frost-10",
]);

const NORD_AURORA_SET = new Set<string>([
  "none",
  "aurora-red",
  "aurora-orange",
  "aurora-yellow",
  "aurora-green",
  "aurora-purple",
]);

export function normalizeParkAccent(value?: string | null): ParkAccentName {
  return value && PARK_ACCENT_SET.has(value)
    ? (value as ParkAccentName)
    : DEFAULT_PARK_ACCENT;
}

export function normalizeNordFrostAccent(value?: string | null): NordFrostAccentName {
  return value && NORD_FROST_SET.has(value)
    ? (value as NordFrostAccentName)
    : DEFAULT_NORD_FROST_ACCENT;
}

export function normalizeNordAuroraAccent(value?: string | null): NordAuroraAccentName {
  return value && NORD_AURORA_SET.has(value)
    ? (value as NordAuroraAccentName)
    : DEFAULT_NORD_AURORA_ACCENT;
}

export function getParkFlavor(
  themeId?: AppTheme | string | null
): "light" | "dark" {
  return normalizeAppTheme(themeId) === "park-dark" ? "dark" : "light";
}

export function isAuroraAccent(accentId?: string | null): boolean {
  return Boolean(accentId && accentId.startsWith("aurora-"));
}

export type ThemeAccentScope = "default" | "full" | "text";

export interface ThemeAccentSelection {
  id: string;
  scope: ThemeAccentScope;
}

/**
 * Resolve which accent id should be written to `<html data-accent>` for the
 * active theme, plus how broadly it may be applied.
 * - Catppuccin: full scope, per-flavor palette.
 * - Park: full scope presets.
 * - Nord: Frost = full scope; Aurora = text/icons only; "default" = native.
 */
export function resolveThemeAccent(
  themeId: AppTheme | string | null | undefined,
  accents: {
    parkAccent: ParkAccentName;
    nordFrostAccent: NordFrostAccentName;
    nordAuroraAccent: NordAuroraAccentName;
    catppuccinAccent: CatppuccinAccentName;
  }
): ThemeAccentSelection {
  const theme = normalizeAppTheme(themeId);

  if (theme.startsWith("catppuccin-")) {
    return { id: accents.catppuccinAccent, scope: "full" };
  }

  if (theme.startsWith("park-")) {
    return { id: normalizeParkAccent(accents.parkAccent), scope: "full" };
  }

  if (theme.startsWith("nord-")) {
    const frost = normalizeNordFrostAccent(accents.nordFrostAccent);
    const aurora = normalizeNordAuroraAccent(accents.nordAuroraAccent);
    if (aurora !== "none") {
      return { id: aurora, scope: "text" };
    }
    if (frost !== "default") {
      return { id: frost, scope: "full" };
    }
    return { id: "default", scope: "default" };
  }

  return { id: "default", scope: "default" };
}
