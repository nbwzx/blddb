export const BIGBLD_CODE_TYPES: string[] = [
  "wing",
  "xcenter",
  "tcenter",
  "midge",
];

export const BLD_CODE_TYPES: string[] = [
  "corner",
  "edge",
  "parity",
  "ltct",
  "twists",
  "flips",
];

// Routes that BldShell renders persistently from the layout.
export function isBldShellRoute(pathname: string): boolean {
  if (/^\/custom\/(corner|edge)$/u.test(pathname)) {
    return true;
  }
  const bigbldType = pathname.startsWith("/bigbld/")
    ? pathname.slice("/bigbld/".length)
    : null;
  if (bigbldType !== null) {
    return BIGBLD_CODE_TYPES.includes(bigbldType);
  }
  return BLD_CODE_TYPES.includes(pathname.slice(1));
}

export const NIGHTMARE_CODE_TYPES: string[] = [
  "corner",
  "edge",
  "2c2c",
  "2e2e",
  "2flips",
  "2twists",
  "3twists",
  "4flips",
  "5style",
  "ltct",
  "parity",
];
