import { Metadata } from "next";
import { notFound } from "next/navigation";
import { preload } from "react-dom";
export const dynamicParams = false;
const bigbldCodeTypes = ["wing", "xcenter", "tcenter", "midge"];

export async function generateStaticParams() {
  return bigbldCodeTypes.map((codeType) => ({ codeType }));
}

export async function generateMetadata({
  params,
}: Readonly<{
  params: Promise<{ codeType: string }>;
}>): Promise<Metadata> {
  const { codeType } = await params;
  if (!bigbldCodeTypes.includes(codeType)) {
    return {
      title: "Error Page",
    };
  }
  return {
    other: {
      title_locales: `${codeType}.title`,
    },
    // other metadata
  };
}

export default async function Page({
  params,
}: Readonly<{
  params: Promise<{ codeType: string }>;
}>) {
  const { codeType } = await params;
  if (!bigbldCodeTypes.includes(codeType)) {
    return notFound();
  }
  preload("/data/algToUrl.json", {
    as: "fetch",
    crossOrigin: "anonymous",
  });
  preload(`/data/bigbld/${codeType}Manmade.json`, {
    as: "fetch",
    crossOrigin: "anonymous",
  });
  return null;
}
