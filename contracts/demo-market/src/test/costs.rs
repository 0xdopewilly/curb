//! What the market's calls cost on the real VM, against Stellar mainnet's
//! limits for one transaction (the same limits as the pool's cost test: 400M
//! instructions, 40 MiB of memory, 400 ledger entries, 200 written, 132,096
//! bytes written, 16,384 bytes of events). The heaviest is a liquidation
//! through Curb: the market reads the pool's pre-flight, sells to the pool
//! (which reads the NAV feed), and pays the liquidator and the borrower.
//!
//! `cargo test -p curb-demo-market costs -- --nocapture` prints the table.

use super::*;

const MAX_INSTRUCTIONS: i64 = 400_000_000;
const MAX_MEMORY: i64 = 41_943_040;
const MAX_ENTRIES: u32 = 400;
const MAX_WRITES: u32 = 200;
const MAX_WRITE_BYTES: u32 = 132_096;
const MAX_EVENT_BYTES: u32 = 16_384;

#[test]
fn every_market_call_fits_a_mainnet_transaction_with_room_to_spare() {
    let Some(w) = Wasm::load() else {
        assert!(
            std::env::var_os("CURB_REQUIRE_WASM").is_none(),
            "CURB_REQUIRE_WASM is set but the Wasm is not built"
        );
        std::println!("skipped: run `stellar contract build` first");
        return;
    };
    let f = Fixture::wasm(&w);
    let mut rows = std::vec::Vec::new();
    let mut measure = |f: &Fixture, call: &'static str| {
        let r = f.env.cost_estimate().resources();
        rows.push((
            call,
            r.instructions,
            r.mem_bytes,
            r.disk_read_entries + r.memory_read_entries + r.write_entries,
            r.write_entries,
            r.write_bytes,
            r.contract_events_size_bytes,
        ));
    };

    let b = f.holder();
    f.curb.deposit(&b, &(1_000 * UNIT));
    measure(&f, "deposit");
    let limit = f.curb.loan(&b).limit;
    f.curb.borrow(&b, &limit);
    measure(&f, "borrow, priced by Curb");
    f.later(HOUR);
    f.curb.liquidate(&f.admin, &b);
    measure(&f, "liquidate through Curb");

    let d = f.holder();
    f.dex.deposit(&d, &(1_000 * UNIT));
    let limit = f.dex.loan(&d).limit;
    f.dex.borrow(&d, &limit);
    measure(&f, "borrow, priced by the pair");
    f.later(HOUR);
    f.dex.liquidate(&f.admin, &d);
    measure(&f, "liquidate into the pair");

    std::println!(
        "\n{:<28} {:>12} {:>7} {:>8} {:>7} {:>6} {:>7}",
        "call",
        "instructions",
        "% limit",
        "memory",
        "entries",
        "writes",
        "events"
    );
    for (call, ins, mem, entries, writes, wb, ev) in &rows {
        std::println!(
            "{:<28} {:>12} {:>6.1}% {:>8} {:>7} {:>6} {:>6.1}%",
            call,
            ins,
            *ins as f64 * 100.0 / MAX_INSTRUCTIONS as f64,
            mem,
            entries,
            writes,
            *ev as f64 * 100.0 / f64::from(MAX_EVENT_BYTES)
        );
        assert!(*ins <= MAX_INSTRUCTIONS * 2 / 3, "{call}: instructions");
        assert!(*mem <= MAX_MEMORY * 2 / 3, "{call}: memory");
        assert!(*entries <= MAX_ENTRIES * 2 / 3, "{call}: entries");
        assert!(*writes <= MAX_WRITES * 2 / 3, "{call}: writes");
        assert!(*wb <= MAX_WRITE_BYTES * 2 / 3, "{call}: write bytes");
        assert!(*ev <= MAX_EVENT_BYTES * 2 / 3, "{call}: events");
    }
}
