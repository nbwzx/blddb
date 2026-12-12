"use client";

import {
  LOCALE_COOKIE,
  LOCALE_STORAGE_KEY,
  normalizeLocale,
  type Locales,
} from "./settings";

const COOKIE_OPTIONS = "path=/; max-age=34560000; SameSite=Lax";

// Best-effort storage write: private mode / quota can throw; never fatal.
function tryWrite(write: () => void): void {
  try {
    write();
  } catch {
    /* ignore storage errors */
  }
}

function readCookie(name: string): string | null {
  try {
    const entry = document.cookie
      .split(";")
      .map((item) => item.trim())
      .find((item) => item.startsWith(`${name}=`));
    return entry?.slice(name.length + 1) || null;
  } catch {
    return null;
  }
}

export function readStoredLocale(): string | null {
  const stored = readCookie(LOCALE_COOKIE);
  if (stored) {
    return stored;
  }
  try {
    return window.localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function persistLocale(locale: Locales): void {
  tryWrite(() => {
    document.cookie = `${LOCALE_COOKIE}=${locale}; ${COOKIE_OPTIONS}`;
  });
  tryWrite(() => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  });
}

export function getDesktopLocale(): Locales {
  return normalizeLocale(readStoredLocale() || navigator.language);
}
