// One ArrayBuffer per set in IndexedDB; deep budgets reach hundreds of MB.

const DB = "blddb-cubolt";
const STORE = "tables";
const OPFS_DIR = "cubolt-tables";

// OPFS names must be filesystem-safe; cache keys are JSON with quotes. IDB keeps the raw key.
const opfsName = (key: string): string => encodeURIComponent(key);

let opened: Promise<IDBDatabase> | null = null;
let tableDir: Promise<FileSystemDirectoryHandle | null> | null = null;

// The unkeyed table store; (re)created when the DB is first opened at version 1.
function shape(request: IDBOpenDBRequest): void {
  const db = request.result;
  if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE);
  db.createObjectStore(STORE);
}

function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = (): void => shape(request);
    request.onsuccess = (): void => {
      const db = request.result;
      // Another tab deleting or upgrading the DB closes this connection.
      db.onversionchange = (): void => {
        db.close();
        opened = null;
      };
      resolve(db);
    };
    request.onerror = (): void =>
      reject(request.error ?? new Error("indexedDB would not open"));
  }).catch((error: unknown) => {
    // A failed open would otherwise be replayed by every call after it.
    opened = null;
    throw error;
  });
  return opened;
}

function opfsDir(): Promise<FileSystemDirectoryHandle | null> {
  tableDir ??= (async () => {
    if (typeof navigator === "undefined" || !navigator.storage?.getDirectory)
      return null;
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle(OPFS_DIR, { create: true });
  })().catch(() => null);
  return tableDir;
}

async function readOpfs(
  key: string,
  expectedBytes?: number,
): Promise<ArrayBuffer | null> {
  const dir = await opfsDir();
  if (dir === null) return null;
  try {
    const file = await (await dir.getFileHandle(opfsName(key))).getFile();
    // An aborted write can leave an empty or partial file; never let it shadow IDB.
    if (
      file.size === 0 ||
      (expectedBytes !== undefined && file.size !== expectedBytes)
    )
      return null;
    return await file.arrayBuffer();
  } catch {
    return null;
  }
}

// Large tables stream straight into the shared buffer, avoiding a full ArrayBuffer copy.
export async function storedTablesInto(
  key: string,
  target: Uint8Array,
): Promise<boolean> {
  const dir = await opfsDir();
  if (dir === null) return false;
  try {
    const file = await (await dir.getFileHandle(opfsName(key))).getFile();
    if (file.size !== target.byteLength) return false;
    const reader = file.stream().getReader();
    let offset = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      target.set(value, offset);
      offset += value.byteLength;
    }
    return offset === target.byteLength;
  } catch {
    return false;
  }
}

// `when` is polled until the transaction settles; a yes aborts it, so a stale store costs nothing.
const ABORT_CHECK_MS = 100;

function run<T>(
  mode: IDBTransactionMode,
  label: string,
  op: (store: IDBObjectStore) => IDBRequest,
  when?: () => boolean,
): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = op(tx.objectStore(STORE));
        const timer =
          when === undefined
            ? undefined
            : setInterval(() => {
                if (!when()) return;
                try {
                  tx.abort();
                } catch {
                  /* nothing left to drop */
                }
              }, ABORT_CHECK_MS);
        const settle = (finish: () => void): void => {
          if (timer !== undefined) clearInterval(timer);
          finish();
        };
        // Writes must wait for commit; req.onsuccess can precede a failed commit.
        req.onsuccess = (): void => {
          if (mode === "readonly") settle(() => resolve(req.result as T));
        };
        tx.oncomplete = (): void => {
          if (mode !== "readonly") settle(() => resolve(req.result as T));
        };
        req.onerror = (): void =>
          settle(() =>
            reject(
              req.error ?? new Error(`the stored tables could not be ${label}`),
            ),
          );
        tx.onabort = (): void =>
          settle(() =>
            reject(tx.error ?? new Error("the tables transaction was dropped")),
          );
        if (when !== undefined && when()) tx.abort();
      }),
  );
}

export async function storedTables(
  key: string,
  expectedBytes?: number,
): Promise<ArrayBuffer | null> {
  const opfs = await readOpfs(key, expectedBytes);
  if (opfs !== null) return opfs;
  const r = await run<ArrayBuffer | Blob | null>("readonly", "read", (s) =>
    s.get(key),
  );
  return r instanceof Blob
    ? r.arrayBuffer()
    : r instanceof ArrayBuffer
      ? r
      : null;
}

export async function storeTables(
  key: string,
  bytes: Uint8Array,
  when?: () => boolean,
): Promise<void> {
  // Prefer OPFS; fall back to IndexedDB if unavailable or the write throws. Single copy.
  const dir = await opfsDir();
  if (dir !== null) {
    if (when?.()) return;
    try {
      const file = await dir.getFileHandle(opfsName(key), { create: true });
      const writable = await file.createWritable({ keepExistingData: true });
      const timer =
        when === undefined
          ? undefined
          : setInterval(() => {
              if (when()) void writable.abort().catch(() => undefined);
            }, ABORT_CHECK_MS);
      try {
        await writable.write(bytes as Uint8Array<ArrayBuffer>);
        await writable.close();
        return;
      } finally {
        if (timer !== undefined) clearInterval(timer);
      }
    } catch {
      /* OPFS write failed; fall through to IndexedDB */
    }
  }
  if (when?.()) return;
  /* Blob reads views directly, so no full copy is needed before the put. */
  await run<void>(
    "readwrite",
    "stored",
    (s) => s.put(new Blob([bytes as Uint8Array<ArrayBuffer>]), key),
    when,
  );
}

// Drop cache entries that no current table key can address.
export async function pruneStaleTables(
  validKeys: readonly string[],
): Promise<void> {
  const allowed = new Set(validKeys);
  const dir = await opfsDir();
  if (dir !== null) {
    for await (const name of dir.keys()) {
      let key = name;
      try {
        key = decodeURIComponent(name);
      } catch {
        /* not a key we wrote */
      }
      if (allowed.has(key)) continue;
      try {
        await dir.removeEntry(name);
      } catch {
        /* another tab may have removed it already */
      }
    }
  }
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const request = store.getAllKeys();
    request.onsuccess = (): void => {
      for (const raw of request.result) {
        if (typeof raw === "string" && !allowed.has(raw)) store.delete(raw);
      }
    };
    request.onerror = (): void =>
      reject(request.error ?? new Error("stored table keys could not be read"));
    tx.oncomplete = (): void => resolve();
    tx.onabort = (): void =>
      reject(tx.error ?? new Error("stale table cleanup was dropped"));
  });
}

export async function forgetTables(): Promise<void> {
  const dir = await opfsDir();
  if (dir !== null) {
    for await (const key of dir.keys()) {
      try {
        await dir.removeEntry(key);
      } catch {
        /* another tab may have removed it already */
      }
    }
  }
  await run<void>("readwrite", "dropped", (s) => s.clear());
}

// Without this the browser may silently drop tables under disk pressure.
export async function askToKeep(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist()) ?? false;
  } catch {
    return false;
  }
}
