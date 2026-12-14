import { BLD_CODE_TYPES } from "@/utils/codeTypes";
import { Metadata } from "next";
import { notFound } from "next/navigation";
import { preload } from "react-dom";
export const dynamicParams = false;
const codeTypes = BLD_CODE_TYPES;

export async function generateStaticParams() {
  return codeTypes.map((codeType) => ({ codeType }));
}

export async function generateMetadata({
  params,
}: Readonly<{
  params: Promise<{ codeType: string }>;
}>): Promise<Metadata> {
  const { codeType } = await params;
  if (!codeTypes.includes(codeType)) {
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
  if (!codeTypes.includes(codeType)) {
    return notFound();
  }
  const dataFiles = [
    "/data/algToUrl.json",
    `/data/${codeType}Manmade.json`,
    `/data/${codeType}Nightmare.json`,
  ];
  if (codeType !== "ltct" && codeType !== "twists") {
    dataFiles.push(`/data/${codeType}NightmareSelected.json`);
  }
  for (const href of dataFiles) {
    preload(href, { as: "fetch", crossOrigin: "anonymous" });
  }
  return null;
}
