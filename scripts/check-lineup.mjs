// Bundles and runs the lineup tests: every scripts/lineup-*.test.ts, or the files named as arguments.
import { build } from "esbuild";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const named = process.argv.slice(2);
const files = named.length ? named : (await readdir("scripts")).filter((f) => /^lineup-.*\.test\.ts$/.test(f)).sort().map((f) => path.join("scripts", f));
if (!files.length) throw new Error("No lineup tests found");
const directory = await mkdtemp(path.join(tmpdir(), "tracker-lineup-tests-"));
try {
  const outputs = [];
  for (const file of files) {
    const outfile = path.join(directory, path.basename(file).replace(/\.ts$/, ".cjs"));
    await build({ entryPoints: [file], outfile, bundle: true, platform: "node", format: "cjs", external: ["pg-native"], jsx: "automatic", logLevel: "error" });
    outputs.push(outfile);
  }
  const result = spawnSync(process.execPath, ["--test", ...outputs], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally { await rm(directory, { recursive: true, force: true }); }
