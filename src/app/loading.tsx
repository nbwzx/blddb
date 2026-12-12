"use client";

import { usePathname } from "next/navigation";
import Loading from "@/components/Loading";
import { isBldShellRoute } from "@/utils/codeTypes";

export default function RouteLoading() {
  const pathname = usePathname();
  // BLD routes render their own loading from the persistent BldShell.
  if (isBldShellRoute(pathname)) {
    return null;
  }
  return <Loading />;
}
