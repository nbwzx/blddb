export const LOCALES = {
  en: { label: "English", flag: "en" },
  "zh-CN": { label: "简体中文", flag: "zh" },
  ja: { label: "日本語", flag: "ja" },
} as const;

export type Locales = keyof typeof LOCALES;
export const supportedLocales = Object.keys(LOCALES) as Locales[];
export const FALLBACK_LOCALE: Locales = "en";
export const LOCALE_COOKIE = "blddb_locale";
export const LOCALE_STORAGE_KEY = "blddb.locale";

export function normalizeLocale(lng: string | null | undefined): Locales {
  if (!lng) {
    return FALLBACK_LOCALE;
  }
  const lower = lng.toLowerCase();
  if (lower.startsWith("zh")) {
    return "zh-CN";
  }
  if (lower.startsWith("ja")) {
    return "ja";
  }
  return FALLBACK_LOCALE;
}
