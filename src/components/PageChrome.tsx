"use client";

import { usePathname } from "next/navigation";
import Header from "@/components/Header";
import ScrollToTop from "@/components/ScrollToTop";

export default function PageChrome() {
  const pathname = usePathname();
  if (pathname === "/cubolt-embed") {
    return null;
  }
  return (
    <>
      <Header />
      <ScrollToTop />
    </>
  );
}
