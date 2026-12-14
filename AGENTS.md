# AGENTS.md

Notes for anyone, human or agent, building, testing or reviewing Curb.

## Layout

- `contracts/` Soroban contracts (Rust, soroban-sdk 28):
  - `interfaces/` shared types and clients: SEP-40 `PriceFeed`, `Desk`, `Ticket`, checked `mul_div`
  - `nav-feed/` SEP-40 NAV feed with publish guards
  - `issuer-desk/` MOCK transfer agent: redemption windows, tickets, faucet
  - `pool/` the Curb pool: `exit`, `deposit`, `withdraw`, `crank`, `preflight`, `quote`, `state`
- `web/` Vite + React + TypeScript app. Contract clients in `web/src/contracts/` are generated from the wasm (`npm run bindings`).
- `scripts/` `deploy.sh`, `seed.sh`, `publish-nav.sh`, `keeper.sh` (bash + stellar-cli)
- `deployments/` live testnet addresses; the app reads these at build time

## Commands

```bash
cargo test                          # all contract tests (about 20 s; includes property tests)
cargo clippy --all-targets          # must stay clean
cargo fmt --check
stellar contract build              # wasm into target/wasm32v1-none/release

cd web
npm ci
npm run dev                         # app against the live testnet contracts, no env vars
npm run build                       # type-check + production build
npm run bindings                    # regenerate TS clients after a contract change (needs a build first)
CHROME=/path/to/chrome npm run e2e  # end-to-end against the live contracts (app running on BASE, default :5173)
```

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
