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
  | "nord-dark";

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
    colors: ["#f4f7fa", "#e8eef5", "#5e81ac", "#2e3440"],
  },
  {
    id: "nord-dark",
    name: "Nord Polar Night",
    isLight: false,
    previewDot: "#88c0d0",
    colors: ["#20252e", "#343b49", "#88c0d0", "#81a1c1"],
  },
];

export const THEME_FAMILIES: ThemeFamily[] = [
  {
    id: "park",
    name: "Park Neutral",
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
      { id: "nord-snow-storm", label: "Snow Storm", isLight: true, colors: ["#f4f7fa", "#e8eef5", "#5e81ac", "#2e3440"] },
      { id: "nord-dark", label: "Polar Night", isLight: false, colors: ["#20252e", "#343b49", "#88c0d0", "#81a1c1"] },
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
