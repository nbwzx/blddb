import { Metadata } from "next";
import { Suspense } from "react";
import CuboltSolver from "./CuboltSolver";

export const metadata: Metadata = {
  other: {
    title_locales: "cubolt.title",
  },
};

export default function CuboltPage() {
  return (
    <Suspense fallback={null}>
      <CuboltSolver />
    </Suspense>
  );
}
