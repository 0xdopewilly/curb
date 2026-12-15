//! What each call costs on the real VM, against Stellar mainnet's limits for
//! one transaction.
//!
//! Every Curb contract runs here as the Wasm that `stellar contract build`
//! produces, so the numbers include the VM. The SDK checks every call against
//! mainnet's limits and fails past one; on top of that this test wants every
//! call, including the worst case (a crank that settles 16 tickets and opens
//! one more), to leave a third of each limit spare. Mainnet's per-transaction
//! limits, read with `stellar network settings` on 2026-12-15: 400M
//! instructions, 40 MiB of memory, 400 ledger entries touched, 200 written,
//! 132,096 bytes written, 16,384 bytes of events.
//!
//! The worst case's tightest limit is event size, not compute: each settled
//! ticket emits about 600 bytes of events (the desk's payment, the USDC
//! transfer, the pool's `collected`). At 16 tickets that is about 62% of the
//! limit, which is why the pool caps open tickets at 16.
//!
//! Without the Wasm (a plain `cargo test` before `stellar contract build`) it
//! says so and passes. CI builds the Wasm first and sets CURB_REQUIRE_WASM.
//! See the table: `cargo test -p curb-pool costs -- --nocapture`.

use super::*;
use soroban_sdk::{
    testutils::{MockAuth, MockAuthInvoke},
    Bytes, IntoVal,
};

const MAX_INSTRUCTIONS: i64 = 400_000_000;
const MAX_MEMORY: i64 = 41_943_040;
const MAX_ENTRIES: u32 = 400;
const MAX_WRITES: u32 = 200;
const MAX_WRITE_BYTES: u32 = 132_096;
const MAX_EVENT_BYTES: u32 = 16_384;

struct Cost {
    call: &'static str,
    instructions: i64,
    memory: i64,
    entries: u32,
    writes: u32,
    write_bytes: u32,
    events: u32,
}

/// Reads the costs of the last top-level call.
fn measure(f: &Fixture, call: &'static str) -> Cost {
    let r = f.env.cost_estimate().resources();
    Cost {
        call,
        instructions: r.instructions,
        memory: r.mem_bytes,
        entries: r.disk_read_entries + r.memory_read_entries + r.write_entries,
        writes: r.write_entries,
        write_bytes: r.write_bytes,
        events: r.contract_events_size_bytes,
    }
}

fn wasm_or_skip() -> Option<Wasm> {
    let wasm = Wasm::load();
    if wasm.is_none() {
        assert!(
            std::env::var_os("CURB_REQUIRE_WASM").is_none(),
            "CURB_REQUIRE_WASM is set but the Wasm is not built"
        );
        std::println!("skipped: run `stellar contract build` first");
    }
    wasm
}

/// The next business day at `hour` ET, `k` business days after Monday 21 Dec.
fn business_day(k: u64, hour: u64) -> u64 {
    MON_0900_EST + (7 * (k / 5) + k % 5) * 86_400 + (hour - 9) * HOUR
}

#[test]
fn every_call_fits_a_mainnet_transaction_with_room_to_spare() {
    let Some(wasm) = wasm_or_skip() else { return };
    let f = Fixture::wasm(&wasm);
    let mut rows = std::vec::Vec::new();

    let lender = Address::generate(&f.env);
    f.usdc_sac.mint(&lender, &(2_000_000 * USDC));
    f.pool.deposit(&lender, &(1_000_000 * USDC), &0);
    rows.push(measure(&f, "deposit, first"));
    f.pool.deposit(&lender, &(1_000 * USDC), &0);
    rows.push(measure(&f, "deposit"));
    let alice = f.holder();
    f.pool.quote(&(100 * SHARE));
    rows.push(measure(&f, "quote (read only)"));
    f.pool.exit(&alice, &(100 * SHARE), &0);
    rows.push(measure(&f, "exit"));
    f.pool.withdraw(&lender, &(1_000 * USDC), &0);
    rows.push(measure(&f, "withdraw"));
    f.pool.crank();
    rows.push(measure(&f, "crank, desk closed"));

    // The worst case: the desk runs out of cash, so tickets pile up to the
    // cap of 16, then it is paid and one crank settles all 16 and opens one
    // more.
    let reserve = f.desk.reserve();
    let sink = Address::generate(&f.env);
    f.usdc.transfer(&f.desk.address, &sink, &reserve);
    let mut day = 0;
    while f.pool.state().open_tickets < MAX_OPEN_TICKETS && day < 40 {
        f.at(business_day(day, 10));
        f.publish(nav(413));
        f.pool.exit(&alice, &(100 * SHARE), &0);
        f.pool.crank();
        if day == 0 {
            rows.push(measure(&f, "crank, hands shares to the desk"));
        }
        day += 1;
    }
    assert_eq!(f.pool.state().open_tickets, MAX_OPEN_TICKETS);

    f.at(business_day(day, 10));
    f.publish(nav(413));
    f.pool.exit(&alice, &(100 * SHARE), &0);
    let report = f.pool.crank();
    rows.push(measure(&f, "crank, 16 tickets the desk can't pay"));
    assert_eq!(report.settled, 0);

    f.usdc_sac.mint(&f.desk.address, &(10_000_000 * USDC));
    let report = f.pool.crank();
    rows.push(measure(&f, "crank, settles 16 and opens 1"));
    assert_eq!(report.settled, MAX_OPEN_TICKETS);
    assert!(report.submitted_ticket > 0);

    std::println!();
    std::println!(
        "{:<38} {:>12} {:>6} {:>10} {:>7} {:>6} {:>8} {:>7} {:>6}",
        "call",
        "instructions",
        "%",
        "memory",
        "entries",
        "writes",
        "written",
        "events",
        "%"
    );
    for c in &rows {
        std::println!(
            "{:<38} {:>12} {:>5.1}% {:>10} {:>7} {:>6} {:>8} {:>7} {:>5.1}%",
            c.call,
            c.instructions,
            c.instructions as f64 * 100.0 / MAX_INSTRUCTIONS as f64,
            c.memory,
            c.entries,
            c.writes,
            c.write_bytes,
            c.events,
            c.events as f64 * 100.0 / MAX_EVENT_BYTES as f64,
        );
    }
    // Every call leaves at least a third of every limit spare.
    let within = |used: i64, max: i64| used * 3 <= max * 2;
    for c in &rows {
        assert!(
            within(c.instructions, MAX_INSTRUCTIONS),
            "{}: instructions",
            c.call
        );
        assert!(within(c.memory, MAX_MEMORY), "{}: memory", c.call);
        assert!(
            within(c.entries.into(), MAX_ENTRIES.into()),
            "{}: ledger entries",
            c.call
        );
        assert!(
            within(c.writes.into(), MAX_WRITES.into()),
            "{}: writes",
            c.call
        );
        assert!(
            within(c.write_bytes.into(), MAX_WRITE_BYTES.into()),
            "{}: bytes written",
            c.call
        );
        assert!(
            within(c.events.into(), MAX_EVENT_BYTES.into()),
            "{}: event bytes",
            c.call
        );
    }
}

/// Each contract can be upgraded by its admin and by no one else. The real
/// thing, with Wasm uploaded on the ledger (hardening.rs only checks that a
/// stranger is turned away).
#[test]
fn only_the_admin_can_upgrade() {
    let Some(wasm) = wasm_or_skip() else { return };
    let f = Fixture::wasm(&wasm);
    let stranger = Address::generate(&f.env);
    let deployer = f.env.deployer();
    let code = [
        (
            f.pool.address.clone(),
            deployer.upload_contract_wasm(Bytes::from_slice(&f.env, &wasm.pool)),
        ),
        (
            f.feed.address.clone(),
            deployer.upload_contract_wasm(Bytes::from_slice(&f.env, &wasm.feed)),
        ),
        (
            f.desk.address.clone(),
            deployer.upload_contract_wasm(Bytes::from_slice(&f.env, &wasm.desk)),
        ),
    ];
    for (i, (contract, hash)) in code.iter().enumerate() {
        let upgrade = |who: &Address| {
            f.env.mock_auths(&[MockAuth {
                address: who,
                invoke: &MockAuthInvoke {
                    contract,
                    fn_name: "upgrade",
                    args: (hash.clone(),).into_val(&f.env),
                    sub_invokes: &[],
                },
            }]);
            match i {
                0 => f.pool.try_upgrade(hash).is_ok(),
                1 => f.feed.try_upgrade(hash).is_ok(),
                _ => f.desk.try_upgrade(hash).is_ok(),
            }
        };
        assert!(!upgrade(&stranger), "a stranger upgraded contract {i}");
        assert!(
            upgrade(&f.admin),
            "the admin could not upgrade contract {i}"
        );
    }
    // Still the same pool afterwards.
    assert_eq!(f.pool.state().supply, 0);
    assert_eq!(f.feed.count(), 1);
}
