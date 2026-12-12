import { createInstance, type i18n } from "i18next";
import { localeResources } from "./resources";
import { FALLBACK_LOCALE, supportedLocales, type Locales } from "./settings";

export function createI18nInstance(locale: Locales): i18n {
  const instance = createInstance();
  // No initReactI18next: it calls setI18n() on a module global, which SSR
  // would overwrite per request. I18nextProvider supplies the instance.
  instance.init({
    lng: locale,
    fallbackLng: FALLBACK_LOCALE,
    supportedLngs: [...supportedLocales],
    // Every locale is bundled up front, so switching is synchronous.
    resources: Object.fromEntries(
      supportedLocales.map((lng) => [
        lng,
        { translation: localeResources[lng] },
      ]),
    ),
    initAsync: false,
  });
  return instance;
}
