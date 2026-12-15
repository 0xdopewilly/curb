// Regenerates the TypeScript clients in src/contracts from the compiled
// contracts (run `stellar contract build` at the repo root first).
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const wasm = join(root, "target/wasm32v1-none/release");
const contracts = {
  pool: "curb_pool",
  desk: "curb_issuer_desk",
  feed: "curb_nav_feed",
  pair: "curb_demo_pair",
  market: "curb_demo_market",
};

for (const [name, crate] of Object.entries(contracts)) {
  // The generator wants to create its output directory itself.
  const tmp = join(mkdtempSync(join(tmpdir(), "curb-")), name);
  execFileSync("stellar", [
    "contract", "bindings", "typescript",
    "--wasm", join(wasm, `${crate}.wasm`),
    "--output-dir", tmp, "--overwrite",
  ], { stdio: "inherit" });
  const dest = resolve(import.meta.dirname, `../src/contracts/${name}.ts`);
  copyFileSync(join(tmp, "src/index.ts"), dest);
  rmSync(resolve(tmp, ".."), { recursive: true, force: true });
  console.log(`src/contracts/${name}.ts`);
}
