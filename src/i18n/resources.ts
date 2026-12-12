import en from "public/locales/en.json";
import ja from "public/locales/ja.json";
import zhCN from "public/locales/zh-CN.json";
import type { Locales } from "./settings";

export type LocaleResources = Record<Locales, Record<string, unknown>>;

export const localeResources: LocaleResources = {
  en,
  "zh-CN": zhCN,
  ja,
};
