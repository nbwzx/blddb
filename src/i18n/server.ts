import {
  FALLBACK_LOCALE,
  LOCALE_COOKIE,
  normalizeLocale,
  type Locales,
} from "./settings";
import { cookies, headers } from "next/headers";

export async function getLocale(): Promise<Locales> {
  // Static export has no request context; the client re-selects the locale.
  if (process.env.STATIC_EXPORT === "1") {
    return FALLBACK_LOCALE;
  }
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  return normalizeLocale(
    cookieLocale || (await headers()).get("accept-language"),
  );
}
