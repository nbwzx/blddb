"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { normalizeLocale, type Locales } from "../i18n/settings";
import {
  getDesktopLocale,
  persistLocale,
  readStoredLocale,
} from "@/i18n/client";
import { createI18nInstance } from "@/i18n/instance";
import { isDesktop } from "@/utils/syncData";

export function LocaleProvider({
  children,
  value,
}: {
  children: ReactNode;
  value: Locales;
}) {
  const [i18n] = useState(() => createI18nInstance(value));

  useEffect(() => {
    if (isDesktop()) {
      const next = getDesktopLocale();
      if (i18n.resolvedLanguage !== next) {
        i18n.changeLanguage(next);
      }
      return;
    }
    // Cookie mirrors localStorage for SSR; refresh it each visit.
    // Switch in place: a reload would drop the current page state.
    const stored = normalizeLocale(readStoredLocale() || value);
    persistLocale(stored);
    if (i18n.resolvedLanguage !== stored) {
      i18n.changeLanguage(stored);
    }
  }, [i18n, value]);

  useEffect(() => {
    const syncHtmlLang = (lng: string) => {
      document.documentElement.lang = normalizeLocale(lng);
    };
    syncHtmlLang(i18n.resolvedLanguage ?? value);
    i18n.on("languageChanged", syncHtmlLang);
    return () => {
      i18n.off("languageChanged", syncHtmlLang);
    };
  }, [i18n, value]);

  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}

export function useLocale(): Locales {
  const { i18n } = useTranslation();
  return normalizeLocale(i18n.resolvedLanguage);
}

export function useSetLocale() {
  const { i18n } = useTranslation();
  return useCallback(
    (locale: Locales) => {
      persistLocale(locale);
      i18n.changeLanguage(locale);
    },
    [i18n],
  );
}
