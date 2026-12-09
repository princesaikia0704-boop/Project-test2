/**
 * Tokenized UI Theme Presets for Corporate Office Store.
 * Each preset maps to CSS custom properties under `[data-ui-theme="<id>"]` in globals.css.
 */

export type UiThemeId =
  | "executive-cobalt"
  | "warm-stone"
  | "airy-sky"
  | "pearl-burgundy";

export interface UiThemePreset {
  id: UiThemeId;
  name: string;
  subtitle: string;
  bestFor: string;
  swatches: {
    canvas: string;
    card: string;
    nav: string;
    accent: string;
    soft: string;
  };
}

export const DEFAULT_UI_THEME: UiThemeId = "executive-cobalt";

export const UI_THEME_PRESETS: UiThemePreset[] = [
  {
    id: "executive-cobalt",
    name: "Executive Cobalt",
    subtitle: "Cool alabaster canvas, crisp bordered cards & cobalt procurement accents",
    bestFor: "Balanced Storefront + Admin Ops",
    swatches: {
      canvas: "#EEF3FA",
      card: "#FFFFFF",
      nav: "#0F172A",
      accent: "#1D4ED8",
      soft: "#EFF6FF",
    },
  },
  {
    id: "warm-stone",
    name: "Warm Stone & Forest",
    subtitle: "Limestone canvas, warm porcelain surfaces & forest ledger accents",
    bestFor: "Daily Employee Ordering",
    swatches: {
      canvas: "#F6F4EF",
      card: "#FFFFFF",
      nav: "#FDFCFA",
      accent: "#166534",
      soft: "#ECFDF5",
    },
  },
  {
    id: "airy-sky",
    name: "Airy Sky & Graphite",
    subtitle: "Sky-mist gradient backdrop, floating toolbar & cerulean controls",
    bestFor: "High-Volume Catalog Browsing",
    swatches: {
      canvas: "#EAF3FC",
      card: "#FFFFFF",
      nav: "#FFFFFF",
      accent: "#0284C7",
      soft: "#E0F2FE",
    },
  },
  {
    id: "pearl-burgundy",
    name: "Pearl Slate & Burgundy",
    subtitle: "Muted pearl gray canvas, obsidian actions & executive burgundy signals",
    bestFor: "Approvals, Workflows & Governance",
    swatches: {
      canvas: "#F3F2F6",
      card: "#FFFFFF",
      nav: "#18181B",
      accent: "#9F1239",
      soft: "#FFF1F2",
    },
  },
];

export function isValidUiTheme(value: string | null | undefined): value is UiThemeId {
  return UI_THEME_PRESETS.some((preset) => preset.id === value);
}

export function applyUiThemeToDocument(themeId: UiThemeId): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-ui-theme", themeId);
}
