// Bundle the cubolt workers with esbuild; wasm bytes come from the cubolt-wasm repo.
const crypto = require("node:crypto");
const esbuild = require("esbuild");
const fs = require("node:fs/promises");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const marker = path.join(root, "public/cubolt/build-hash.txt");
const workers = [
  ["cuboltBuild.worker.ts", "build-worker.js"],
  ["cuboltBuildThread.worker.ts", "build-thread-worker.js"],
  ["cuboltSolveThread.worker.ts", "solve-thread-worker.js"],
  ["cuboltCtPrun.worker.ts", "ctprun-worker.js"],
];
const buildOptions = {
  absWorkingDir: root,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  logLevel: "warning",
};

async function sourceHash() {
  const files = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const found = await Promise.all(
      entries.map(
        async (entry: import("node:fs").Dirent): Promise<string[]> => {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            await walk(full);
            return [];
          }
          if (entry.name.endsWith(".ts")) {
            return [path.relative(root, full).replace(/\\/gu, "/")];
          }
          return [];
        },
      ),
    );
    files.push(...found.flat());
  };
  await walk(path.join(root, "src/lib/cubolt"));
  files.push(
    path.relative(root, __filename).replace(/\\/gu, "/"),
    "package.json",
    "package-lock.json",
    "tsconfig.json",
  );
  files.sort();

  const contents = await Promise.all(
    files.map(async (file) =>
      (await fs.readFile(path.join(root, file), "utf8")).replace(
        /\r\n/gu,
        "\n",
      ),
    ),
  );
  const hash = crypto.createHash("sha256");
  files.forEach((file, index) => {
    hash.update(file);
    hash.update(contents[index]);
  });
  return hash.digest("hex");
}

async function readMarker() {
  try {
    return (await fs.readFile(marker, "utf8")).trim();
  } catch {
    return null;
  }
}

async function runBuild() {
  const hash = await sourceHash();
  const outputs = await Promise.all(
    workers.map(async ([, out]) => {
      try {
        await fs.access(path.join(root, "public/cubolt", out));
        return true;
      } catch {
        return false;
      }
    }),
  );
  if ((await readMarker()) === hash && outputs.every(Boolean)) {
    process.stdout.write("cubolt workers unchanged; skipping build\n");
    return;
  }
  await Promise.all(
    workers.map(([src, out]) =>
      esbuild.build({
        ...buildOptions,
        entryPoints: [`src/lib/cubolt/engine/workers/${src}`],
        outfile: `public/cubolt/${out}`,
      }),
    ),
  );
  await fs.mkdir(path.dirname(marker), { recursive: true });
  const tempMarker = `${marker}.tmp`;
  await fs.writeFile(tempMarker, `${hash}\n`);
  await fs.rename(tempMarker, marker);
}

let inflight: Promise<void> | null = null;
function buildCuboltWorkers(): Promise<void> {
  // Run once per process; Next loads the config more than once. Retry on failure.
  inflight ??= runBuild().catch((error: unknown) => {
    inflight = null;
    throw error;
  });
  return inflight;
}

module.exports = { buildCuboltWorkers, sourceHash };

if (require.main === module) {
  buildCuboltWorkers().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack : error}\n`);
    process.exitCode = 1;
  });
}
