// Small helpers shared by cubolt workers and threads.
export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function post(msg: unknown, transfer?: Transferable[]): void {
  (
    self as unknown as { postMessage: (m: unknown, t?: Transferable[]) => void }
  ).postMessage(msg, transfer ?? []);
}
