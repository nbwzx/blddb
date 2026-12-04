// Blob URL bypasses COEP's Worker-script block.

const cache = new Map<string, string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
// Dedup concurrent cold fetches per path so a second miss can't leak the first Blob URL.
const inflight = new Map<string, Promise<string>>();
// Workers fetch the script at construction; free the blob once it is idle.
const RELEASE_MS = 60_000;

function keep(path: string, url: string): string {
  const old = timers.get(path);
  if (old !== undefined) clearTimeout(old);
  timers.set(
    path,
    setTimeout(() => {
      cache.delete(path);
      timers.delete(path);
      URL.revokeObjectURL(url);
    }, RELEASE_MS),
  );
  return url;
}

async function create(path: string): Promise<string> {
  // A blob worker's base URL is blob:, so resolve the path against the page origin.
  const absolute = new URL(path, self.location.origin).href;
  const res = await fetch(absolute);
  if (!res.ok)
    throw new Error(
      `cubolt worker fetch failed (HTTP ${res.status}): ${absolute}`,
    );
  const src = await res.text();
  const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
  cache.set(path, url);
  return keep(path, url);
}

export async function blobWorkerUrl(path: string): Promise<string> {
  const hit = cache.get(path);
  if (hit !== undefined) return keep(path, hit);
  const pending = inflight.get(path);
  if (pending !== undefined) return pending;
  const work = create(path).finally(() => inflight.delete(path));
  inflight.set(path, work);
  return work;
}
