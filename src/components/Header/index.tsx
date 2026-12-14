"use client";

import Image from "next/image";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState, useRef } from "react";
import ThemeToggler from "./ThemeToggler";
import menuData from "./menuData";
import LanguageToggler from "./LanguageToggler";
import HeaderSearch from "./HeaderSearch";
import SyncButton from "../SyncButton";
import { useTranslation } from "react-i18next";
import { updateMetadata } from "./updateMetadata";
import { useClickOutside } from "@/hooks/useClickOutside";
import { useAppContext } from "@/components/context";

// Next only exposes navigation intent to <Link> descendants; relay it to the
// layout shell so a slow route swap cannot freeze the previous sheet silently.
const NavPendingSignal = () => {
  const { pending } = useLinkStatus();
  const { setNavPending } = useAppContext();
  const key = useId();
  useEffect(() => {
    setNavPending(key, pending);
    return () => {
      setNavPending(key, false);
    };
  }, [key, pending, setNavPending]);
  return null;
};

const Header = () => {
  const { t } = useTranslation();

  // Navbar toggle
  const [navbarOpen, setNavbarOpen] = useState(false);
  const navbarToggleHandler = () => {
    setNavbarOpen(!navbarOpen);
  };

  // Sticky Navbar
  const [sticky, setSticky] = useState(false);

  useEffect(() => {
    const handleStickyNavbar = () => setSticky(window.scrollY >= 25);
    window.addEventListener("scroll", handleStickyNavbar);
    return () => window.removeEventListener("scroll", handleStickyNavbar);
  }, []);

  // Keep the document title in sync with routes and the active language.
  useEffect(() => updateMetadata(document, t), [t]);

  // submenu handler
  const [openIndex, setOpenIndex] = useState(-1);
  const handleSubmenu = (index: number) => {
    if (openIndex === index) {
      setOpenIndex(-1);
    } else {
      setOpenIndex(index);
    }
  };

  const divRef = useRef<HTMLDivElement>(null);
  useClickOutside(divRef, () => setNavbarOpen(false));

  const pathname = usePathname();

  return (
    <>
      <header
        className={`header top-0 left-0 z-40 flex w-[100vw] items-center ${
          sticky
            ? "shadow-sticky dark:bg-gray-dark dark:shadow-sticky-dark fixed z-[41] bg-white bg-white/80 backdrop-blur-sm transition"
            : "absolute bg-transparent"
        }`}
      >
        <div className="container">
          <div className="relative -mx-4 flex items-center justify-between">
            <div className="w-52 max-w-full min-w-[140px] px-2 xl:mr-12">
              <Link
                href="/"
                className={`header-logo block w-full ${
                  sticky ? "py-4 lg:py-4" : "py-6"
                } `}
              >
                <NavPendingSignal />
                <Image
                  src="/images/logo/logo-2.svg"
                  alt="logo"
                  width={183}
                  height={48}
                  loading="eager"
                  className="w-full dark:hidden"
                />
                <Image
                  src="/images/logo/logo.svg"
                  alt="logo"
                  width={183}
                  height={48}
                  loading="eager"
                  className="hidden w-full dark:block"
                />
              </Link>
            </div>
            <div className="flex w-full items-center justify-between px-0 xl:px-4">
              <div ref={divRef}>
                <button
                  onClick={navbarToggleHandler}
                  id="navbarToggler"
                  aria-label="Mobile Menu"
                  className="ring-primary absolute top-1/2 right-4 z-1 block translate-y-[-50%] rounded-lg px-3 py-[6px] focus:ring-2 xl:hidden"
                >
                  <span
                    className={`relative my-1.5 block h-0.5 w-[30px] bg-black transition-all duration-300 dark:bg-white ${
                      navbarOpen ? "top-[7px] rotate-45" : " "
                    }`}
                  />
                  <span
                    className={`relative my-1.5 block h-0.5 w-[30px] bg-black transition-all duration-300 dark:bg-white ${
                      navbarOpen ? "opacity-0" : " "
                    }`}
                  />
                  <span
                    className={`relative my-1.5 block h-0.5 w-[30px] bg-black transition-all duration-300 dark:bg-white ${
                      navbarOpen ? "top-[-8px] -rotate-45" : " "
                    }`}
                  />
                </button>
                <nav
                  id="navbarCollapse"
                  className={`navbar border-body-color/50 dark:border-body-color/50 dark:bg-dark absolute right-0 z-30 w-[210px] rounded border bg-white px-3 py-3 duration-300 xl:visible xl:static xl:w-auto xl:border-none xl:!bg-transparent xl:p-0 xl:opacity-100 ${
                    navbarOpen
                      ? "visibility top-[calc(100%-16px)] opacity-100"
                      : "invisible top-[120%] opacity-0"
                  }`}
                >
                  <ul className="block xl:flex xl:space-x-2">
                    {menuData.map((menuItem, menuIndex) => (
                      <li key={menuIndex} className="group relative">
                        {menuItem.path ? (
                          <Link
                            href={menuItem.path}
                            target={
                              menuItem.path.startsWith("http")
                                ? "_blank"
                                : "_self"
                            }
                            onClick={() => setNavbarOpen(false)}
                            className={`flex py-2 text-base font-bold whitespace-nowrap xl:mr-0 xl:inline-flex xl:px-1 xl:font-medium ${
                              pathname === menuItem.path
                                ? "text-primary dark:text-white"
                                : "text-dark hover:text-primary dark:hover:text-primary dark:text-white"
                            }`}
                          >
                            <NavPendingSignal />
                            {t(menuItem.title)}
                          </Link>
                        ) : (
                          <>
                            <p
                              onClick={() => handleSubmenu(menuIndex)}
                              onMouseOver={() => {
                                if (window.innerWidth >= 1200) {
                                  setOpenIndex(menuIndex);
                                  setNavbarOpen(true);
                                }
                              }}
                              className={
                                "text-dark group-hover:text-primary dark:group-hover:text-primary flex cursor-pointer items-center justify-between py-2 text-base font-bold whitespace-nowrap xl:mr-0 xl:inline-flex xl:px-1 xl:font-medium dark:text-white"
                              }
                            >
                              {t(menuItem.title)}
                              <span
                                className={`transition-transform duration-200 xl:group-hover:rotate-180 ${
                                  openIndex === menuIndex && navbarOpen
                                    ? "max-xl:rotate-180"
                                    : ""
                                }`}
                              >
                                <svg width="25" height="24" viewBox="0 0 25 24">
                                  <path
                                    fillRule="evenodd"
                                    clipRule="evenodd"
                                    d="M6.29289 8.8427C6.68342 8.45217 7.31658 8.45217 7.70711 8.8427L12 13.1356L16.2929 8.8427C16.6834 8.45217 17.3166 8.45217 17.7071 8.8427C18.0976 9.23322 18.0976 9.86639 17.7071 10.2569L12 15.964L6.29289 10.2569C5.90237 9.86639 5.90237 9.23322 6.29289 8.8427Z"
                                    fill="currentColor"
                                  />
                                </svg>
                              </span>
                            </p>
                            <div
                              className={`submenu before:absolute before:-top-2 before:left-0 before:h-2 before:w-full before:content-[''] relative top-full left-0 z-30 min-w-[176px] bg-white transition-[opacity,transform] duration-150 dark:bg-dark xl:absolute xl:-left-3.5 xl:invisible xl:-translate-y-1 xl:rounded-lg xl:border xl:border-stroke-stroke xl:bg-white xl:p-1.5 xl:opacity-0 xl:shadow-lg xl:dark:border-stroke-dark xl:dark:bg-gray-dark xl:dark:shadow-black/40 ${
                                openIndex === menuIndex && navbarOpen
                                  ? "block xl:group-hover:visible xl:group-hover:translate-y-0 xl:group-hover:opacity-100"
                                  : "hidden"
                              }`}
                            >
                              {menuItem.submenu &&
                                menuItem.submenu.map(
                                  (submenuItem, submenuIndex) => (
                                    <Link
                                      href={submenuItem.path as string}
                                      target={
                                        (submenuItem.path as string).startsWith(
                                          "http",
                                        )
                                          ? "_blank"
                                          : "_self"
                                      }
                                      onClick={() => {
                                        setNavbarOpen(false);
                                      }}
                                      key={submenuIndex}
                                      className={`text-dark hover:bg-primary/10 hover:text-primary dark:hover:bg-white/10 dark:hover:text-primary block rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors dark:text-white ${
                                        // cubolt needs memory + COI unavailable on phones
                                        submenuItem.path === "/cubolt"
                                          ? "hidden lg:block"
                                          : "block"
                                      }`}
                                    >
                                      <NavPendingSignal />
                                      {t(submenuItem.title)}
                                    </Link>
                                  ),
                                )}
                            </div>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </nav>
              </div>
              <div className="flex shrink-0 items-center justify-end pr-16 xl:pr-0">
                {/* The homepage has its own large search box. */}
                {pathname !== "/" && <HeaderSearch />}
                <SyncButton />
                <div>
                  <LanguageToggler />
                </div>
                <div>
                  <ThemeToggler />
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>
    </>
  );
};

export default Header;
