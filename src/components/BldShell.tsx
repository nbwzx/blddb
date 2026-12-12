"use client";

import { useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import Loading from "@/components/Loading";
import { useAppContext } from "@/components/context";
import {
  BIGBLD_CODE_TYPES,
  BLD_CODE_TYPES,
  isBldShellRoute,
} from "@/utils/codeTypes";

// Keep BLD/Custom out of the root chunk; only the active route loads its code.
const BLD = dynamic(() => import("./BLD"), { loading: () => <Loading /> });
const Custom = dynamic(() => import("./Custom"), {
  loading: () => <Loading />,
});

// Layout-hosted pages: codeType switches update props instead of remounting.
export default function BldShell() {
  const pathname = usePathname();
  const router = useRouter();
  const search = useSearchParams().toString();
  const { navPending, setNavPending, searchNonce } = useAppContext();
  const customType = /^\/custom\/(corner|edge)$/u.exec(pathname)?.[1];
  const bigbldType = pathname.startsWith("/bigbld/")
    ? pathname.slice("/bigbld/".length)
    : null;
  const bldType = pathname.slice(1);
  const active = isBldShellRoute(pathname);
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  // Warm the sibling routes so switches commit from cache, not a fetch.
  useEffect(() => {
    if (!active) {
      return;
    }
    for (const t of BLD_CODE_TYPES) {
      router.prefetch(`/${t}`);
    }
    for (const t of BIGBLD_CODE_TYPES) {
      router.prefetch(`/bigbld/${t}`);
    }
    router.prefetch("/custom/corner");
    router.prefetch("/custom/edge");
  }, [active, router]);

  useEffect(() => {
    const handlePopState = () => {
      if (pathnameRef.current !== window.location.pathname) {
        setNavPending("popstate", true);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [setNavPending]);

  useEffect(() => {
    setNavPending("popstate", false);
  }, [pathname, search, setNavPending]);

  let sheet = null;
  if (customType) {
    sheet = <Custom codeType={customType} />;
  } else if (bigbldType && BIGBLD_CODE_TYPES.includes(bigbldType)) {
    sheet = (
      <BLD codeType={bigbldType} search={search} searchNonce={searchNonce} />
    );
  } else if (BLD_CODE_TYPES.includes(bldType)) {
    sheet = (
      <BLD codeType={bldType} search={search} searchNonce={searchNonce} />
    );
  }
  if (!sheet) {
    return null;
  }

  // Cover the stale sheet while navigation is pending. Keeping it mounted
  // preserves the uncontrolled input and refs across a same-route search.
  return (
    <div className="relative">
      {sheet}
      {active && navPending && (
        <div className="dark:bg-gray-dark absolute inset-0 z-10 bg-[#FCFCFC]">
          <Loading />
        </div>
      )}
    </div>
  );
}
