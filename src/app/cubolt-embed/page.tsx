import type { Metadata } from "next";
import { metadata as cuboltMetadata } from "../cubolt/page";

export { default } from "../cubolt/page";

// Embed route duplicates /cubolt content; keep it out of search indexes.
export const metadata: Metadata = {
  ...cuboltMetadata,
  robots: { index: false, follow: false },
};
