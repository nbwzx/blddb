"use client";

import { ThemeProvider } from "next-themes";
import React from "react";
import { SyncProvider } from "@/components/SyncProvider";
import { getItem, setItem } from "@/utils/settings";
import codeConverter from "@/utils/codeConverter";
import bigbldCodeConverter from "@/utils/bigbldCodeConverter";

if (
  typeof window !== "undefined" &&
  getItem("code") === null &&
  !navigator.language.startsWith("zh")
) {
  setItem("code", codeConverter.letteringSchemes["Speffz"]);
  setItem("bigbldCode", bigbldCodeConverter.letteringSchemes["Speffz"]);
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" enableSystem={false} defaultTheme="dark">
      <SyncProvider>{children}</SyncProvider>
    </ThemeProvider>
  );
}
