# AGENTS.md

Notes for anyone, human or agent, building, testing or reviewing Curb.

## Layout

- `contracts/` Soroban contracts (Rust, soroban-sdk 28):
  - `interfaces/` shared types and clients: SEP-40 `PriceFeed`, `Desk`, `Ticket`, checked `mul_div`
  - `nav-feed/` SEP-40 NAV feed with publish guards
  - `issuer-desk/` MOCK transfer agent: redemption windows, tickets, faucet
  - `pool/` the Curb pool: `exit`, `deposit`, `withdraw`, `crank`, `preflight`, `quote`, `state`
- `web/` Vite + React + TypeScript app. Contract clients in `web/src/contracts/` are generated from the wasm (`npm run bindings`).
- `scripts/` `deploy.sh`, `seed.sh`, `publish-nav.sh`, `keeper.sh`, `heartbeat-watch.sh`, `verify-deployed.sh` (bash + stellar-cli)
- `docs/SECURITY.md` risks, what stops each one and the test that proves it; costs on mainnet's limits; mutation testing
- `deployments/` live testnet addresses; the app reads these at build time

## Commands

```bash
stellar contract build              # wasm into target/wasm32v1-none/release (Rust pinned in rust-toolchain.toml)
cargo test                          # all contract tests (about 40 s; property tests; costs.rs runs on the Wasm above, or skips without it)
CURB_REQUIRE_WASM=1 cargo test      # as CI: fail instead of skipping when the Wasm is missing
cargo test -p curb-pool costs -- --nocapture   # cost table against mainnet's per-transaction limits
scripts/verify-deployed.sh          # every contract in deployments/ is byte for byte this build
cargo mutants -j 1 -f contracts/pool/src/pricing.rs   # mutation testing locally (heavy: one job only on small machines)
# the full run is .github/workflows/mutants.yml (Actions → mutants → Run workflow); a miss fails it
# unless it is explained in .github/mutants-equivalent.txt
cargo clippy --all-targets          # must stay clean
cargo fmt --check

cd web
npm ci
npm run dev                         # app against the live testnet contracts, no env vars
npm run build                       # type-check + production build
npm run bindings                    # regenerate TS clients after a contract change (needs a build first)
CHROME=/path/to/chrome npm run e2e  # end-to-end against the live contracts (app running on BASE, default :5173)
FLOW=proof PROOF_OUT=run.json CHROME=… npm run e2e   # the hourly proof run (no DEX swap, exits on both clocks)
PROOF_OUT=run.json node e2e/cycle.mjs                 # follow that exit through hand-off and settlement
node e2e/proof-report.mjs <dir>                       # runs.jsonl -> README.md + status.json (proof branch)
```

## Scheduled jobs

- `.github/workflows/heartbeat.yml` is the clock: GitHub's cron dropped most runs, so it holds one runner, dispatches the two jobs below on time, and hands over to its successor every ~5h40m. Cancel the running heartbeat to stop the chain. A local cron restarts it if nothing is queued.
- `.github/workflows/keeper.yml` every 10 minutes: `scripts/keeper.sh` (NAV when due, crank when there is work). Uses the `CURB_KEEPER_SECRET` testnet key.
- `.github/workflows/proof.yml` hourly: the proof run against production, logged to the `proof` branch. No secrets. Pushes only to `proof`.

## Environment

None needed to run the app. Optional:

- `VITE_DEPLOYMENT=<name>` pins the app to `deployments/<name>.json`. Without it, users switch between the `weekly` and `rapid` deployments in the app (`?clock=rapid`).
- `VITE_RPC_URL`, `VITE_HORIZON_URL` override the public testnet endpoints.

Scripts take stellar-cli identity names (`ADMIN`, `ISSUER`, `PUBLISHER`, `KEEPER`, …); see the header of each script. Never commit keys: `.stellar/`, `*.key` and `.env*` are ignored.

## Rules the code keeps

- Pricing rounds in the pool's favour: gross down, fee up. `web/src/lib/pricing.ts` must stay a line-for-line port of `contracts/pool/src/pricing.rs`.
- Exits need a `Go` pre-flight. Deposits and withdrawals need a trusted NAV only while the pool holds fund shares. Withdrawals ignore the pause.
- `crank` is permissionless and must never be needed for an exit to pay.
- Mocks are declared: the fund token and the issuer desk. Keep `README.md`'s "Real and mock" table true when anything changes.
