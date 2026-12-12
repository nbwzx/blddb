"use client";

import { useCallback, useRef, useState, type CSSProperties } from "react";
import { useLocale, useSetLocale } from "@/app/localeProvider";
import { LOCALES, supportedLocales, type Locales } from "@/i18n/settings";
import { useClickOutside } from "@/hooks/useClickOutside";

const flagStyle = (locale: Locales): CSSProperties => ({
  backgroundImage: `url(/images/language/${LOCALES[locale].flag}.png)`,
  backgroundRepeat: "no-repeat",
  backgroundPosition: "left bottom 4px",
  marginLeft: "4px",
});

const LanguageToggler = () => {
  const setLocale = useSetLocale();
  const currentLocale = useLocale();
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const divRef = useRef<HTMLDivElement>(null);

  const toggleDropdown = useCallback(() => {
    setIsDropdownOpen((open) => !open);
  }, []);

  const updateLanguage = useCallback(
    (next: Locales) => {
      setLocale(next);
      setIsDropdownOpen(false);
    },
    [setLocale],
  );

  useClickOutside(divRef, () => setIsDropdownOpen(false));

  return (
    <div ref={divRef} className="language">
      <div
        className="status_circle"
        style={flagStyle(currentLocale)}
        onClick={toggleDropdown}
      >
        {LOCALES[currentLocale].label}
      </div>
      <div
        className="dropdown-content"
        style={{ display: isDropdownOpen ? "block" : "none" }}
      >
        {supportedLocales
          .filter((lang) => lang !== currentLocale)
          .map((lang) => (
            <div
              className="status_circle"
              style={flagStyle(lang)}
              key={lang}
              onClick={() => updateLanguage(lang)}
            >
              {LOCALES[lang].label}
            </div>
          ))}
      </div>
    </div>
  );
};

export default LanguageToggler;
