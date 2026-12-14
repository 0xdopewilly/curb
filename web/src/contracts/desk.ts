import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}




export const Errors = {
  /**
   * Redemptions are only taken inside the window.
   */
  1: {message:"WindowClosed"},
  /**
   * The NAV feed has no print for the fund.
   */
  2: {message:"NoNav"},
  /**
   * The latest print is older than `max_nav_age_secs`.
   */
  3: {message:"StaleNav"},
  4: {message:"TicketNotFound"},
  5: {message:"AlreadyClaimed"},
  6: {message:"NotSettled"},
  /**
   * The desk does not hold enough cash to pay this ticket yet.
   */
  7: {message:"ReserveShort"},
  8: {message:"NotPositive"},
  9: {message:"BadConfig"},
  10: {message:"FaucetCooldown"},
  11: {message:"FaucetOff"},
  12: {message:"MathOverflow"}
}



/**
 * Testnet faucet settings. `amount == 0` switches the faucet off.
 */
export interface FaucetConfig {
  amount: i128;
  cooldown_secs: u64;
}




export type Schedule = {tag: "Weekly", values: readonly [WeeklyWindow]} | {tag: "Rapid", values: readonly [RapidWindow]};


/**
 * A compressed clock for demos: a window of `open_secs` at the start of
 * every `period_secs`, each request settling `settle_secs` later.
 */
export interface RapidWindow {
  open_secs: u64;
  period_secs: u64;
  settle_secs: u64;
}


/**
 * Business-day window, the way a US money-market fund takes redemptions:
 * Monday to Friday between two local times, settled the next business day
 * when the window opens. Holidays are not modelled.
 */
export interface WeeklyWindow {
  /**
 * Seconds after local midnight the window closes.
 */
close_secs: u32;
  /**
 * Seconds after local midnight the window opens.
 */
open_secs: u32;
  /**
 * Local time minus UTC, in seconds (US Eastern standard time is -18000).
 */
utc_offset_secs: i64;
}


/**
 * A redemption request held by a fund's desk.
 */
export interface Ticket {
  claimed: boolean;
  id: u64;
  /**
 * NAV the request was struck at, in the feed's decimals.
 */
nav: i128;
  owner: string;
  /**
 * Cash owed at settlement (7 decimals).
 */
payout: i128;
  requested_at: u64;
  settles_at: u64;
  /**
 * Fund shares handed in (7 decimals).
 */
shares: i128;
}


/**
 * A redemption window, `[opens_at, closes_at)` in ledger seconds.
 */
export interface Window {
  closes_at: u64;
  opens_at: u64;
}

export interface Client {
  /**
   * Construct and simulate a fund transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  fund: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a claim transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  claim: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a faucet transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Testnet only: approves the caller and sends them demo shares, at most
   * once per cooldown. A classic account needs a trustline to the fund
   * token first.
   */
  faucet: ({holder}: {holder: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a ticket transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  ticket: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Ticket>>>

  /**
   * Construct and simulate a window transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  window: ({at}: {at: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Window>>

  /**
   * Construct and simulate a approve transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Approves `holder` to hold fund shares (the transfer agent's KYC step).
   */
  approve: ({holder}: {holder: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a is_open transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  is_open: ({at}: {at: u64}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a next_id transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  next_id: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a reserve transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cash on hand to pay settlements.
   */
  reserve: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  upgrade: ({wasm_hash}: {wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a schedule transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  schedule: (options?: MethodOptions) => Promise<AssembledTransaction<Schedule>>

  /**
   * Construct and simulate a set_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_admin: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_faucet transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_faucet: ({faucet}: {faucet: FaucetConfig}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a settles_at transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * When a request made at `at` would settle.
   */
  settles_at: ({at}: {at: u64}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a set_schedule transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_schedule: ({schedule}: {schedule: Schedule}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a faucet_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  faucet_config: (options?: MethodOptions) => Promise<AssembledTransaction<FaucetConfig>>

  /**
   * Construct and simulate a request_redemption transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Takes `shares` back at the latest NAV. The shares are burned now; the
   * cash is owed to `owner` from `settles_at`.
   */
  request_redemption: ({owner, shares}: {owner: string, shares: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Ticket>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admin, fund, usdc, feed, schedule, max_nav_age_secs, faucet}: {admin: string, fund: string, usdc: string, feed: string, schedule: Schedule, max_nav_age_secs: u64, faucet: FaucetConfig},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({admin, fund, usdc, feed, schedule, max_nav_age_secs, faucet}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAADAAAAC1SZWRlbXB0aW9ucyBhcmUgb25seSB0YWtlbiBpbnNpZGUgdGhlIHdpbmRvdy4AAAAAAAAMV2luZG93Q2xvc2VkAAAAAQAAACdUaGUgTkFWIGZlZWQgaGFzIG5vIHByaW50IGZvciB0aGUgZnVuZC4AAAAABU5vTmF2AAAAAAAAAgAAADJUaGUgbGF0ZXN0IHByaW50IGlzIG9sZGVyIHRoYW4gYG1heF9uYXZfYWdlX3NlY3NgLgAAAAAACFN0YWxlTmF2AAAAAwAAAAAAAAAOVGlja2V0Tm90Rm91bmQAAAAAAAQAAAAAAAAADkFscmVhZHlDbGFpbWVkAAAAAAAFAAAAAAAAAApOb3RTZXR0bGVkAAAAAAAGAAAAOlRoZSBkZXNrIGRvZXMgbm90IGhvbGQgZW5vdWdoIGNhc2ggdG8gcGF5IHRoaXMgdGlja2V0IHlldC4AAAAAAAxSZXNlcnZlU2hvcnQAAAAHAAAAAAAAAAtOb3RQb3NpdGl2ZQAAAAAIAAAAAAAAAAlCYWRDb25maWcAAAAAAAAJAAAAAAAAAA5GYXVjZXRDb29sZG93bgAAAAAACgAAAAAAAAAJRmF1Y2V0T2ZmAAAAAAAACwAAAAAAAAAMTWF0aE92ZXJmbG93AAAADA==",
        "AAAABQAAAAAAAAAAAAAACkZhdWNldERyaXAAAAAAAAIAAAAEZGVzawAAAARkcmlwAAAAAgAAAAAAAAAGaG9sZGVyAAAAAAATAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=",
        "AAAAAQAAAD9UZXN0bmV0IGZhdWNldCBzZXR0aW5ncy4gYGFtb3VudCA9PSAwYCBzd2l0Y2hlcyB0aGUgZmF1Y2V0IG9mZi4AAAAAAAAAAAxGYXVjZXRDb25maWcAAAACAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAADWNvb2xkb3duX3NlY3MAAAAAAAAG",
        "AAAABQAAAAAAAAAAAAAADkhvbGRlckFwcHJvdmVkAAAAAAACAAAABGRlc2sAAAAIYXBwcm92ZWQAAAABAAAAAAAAAAZob2xkZXIAAAAAABMAAAABAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAEVJlZGVtcHRpb25TZXR0bGVkAAAAAAAAAgAAAARkZXNrAAAAB3NldHRsZWQAAAAAAwAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAAAAAAAACaWQAAAAAAAYAAAAAAAAAAAAAAAZwYXlvdXQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAE1JlZGVtcHRpb25SZXF1ZXN0ZWQAAAAAAgAAAARkZXNrAAAACXJlcXVlc3RlZAAAAAAAAAYAAAAAAAAABW93bmVyAAAAAAAAEwAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAAAAAAAAAAAGc2hhcmVzAAAAAAALAAAAAAAAAAAAAAADbmF2AAAAAAsAAAAAAAAAAAAAAAZwYXlvdXQAAAAAAAsAAAAAAAAAAAAAAApzZXR0bGVzX2F0AAAAAAAGAAAAAAAAAAI=",
        "AAAAAAAAAAAAAAAEZnVuZAAAAAAAAAABAAAAEw==",
        "AAAAAAAAAAAAAAAFY2xhaW0AAAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAL",
        "AAAAAAAAAJVUZXN0bmV0IG9ubHk6IGFwcHJvdmVzIHRoZSBjYWxsZXIgYW5kIHNlbmRzIHRoZW0gZGVtbyBzaGFyZXMsIGF0IG1vc3QKb25jZSBwZXIgY29vbGRvd24uIEEgY2xhc3NpYyBhY2NvdW50IG5lZWRzIGEgdHJ1c3RsaW5lIHRvIHRoZSBmdW5kCnRva2VuIGZpcnN0LgAAAAAAAAZmYXVjZXQAAAAAAAEAAAAAAAAABmhvbGRlcgAAAAAAEwAAAAEAAAAL",
        "AAAAAAAAAAAAAAAGdGlja2V0AAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPoAAAH0AAAAAZUaWNrZXQAAA==",
        "AAAAAAAAAAAAAAAGd2luZG93AAAAAAABAAAAAAAAAAJhdAAAAAAABgAAAAEAAAfQAAAABldpbmRvdwAA",
        "AAAAAAAAAEZBcHByb3ZlcyBgaG9sZGVyYCB0byBob2xkIGZ1bmQgc2hhcmVzICh0aGUgdHJhbnNmZXIgYWdlbnQncyBLWUMgc3RlcCkuAAAAAAAHYXBwcm92ZQAAAAABAAAAAAAAAAZob2xkZXIAAAAAABMAAAAA",
        "AAAAAAAAAAAAAAAHaXNfb3BlbgAAAAABAAAAAAAAAAJhdAAAAAAABgAAAAEAAAAB",
        "AAAAAAAAAAAAAAAHbmV4dF9pZAAAAAAAAAAAAQAAAAY=",
        "AAAAAAAAACBDYXNoIG9uIGhhbmQgdG8gcGF5IHNldHRsZW1lbnRzLgAAAAdyZXNlcnZlAAAAAAAAAAABAAAACw==",
        "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAA=",
        "AAAAAAAAAAAAAAAIc2NoZWR1bGUAAAAAAAAAAQAAB9AAAAAIU2NoZWR1bGU=",
        "AAAAAAAAAAAAAAAJc2V0X2FkbWluAAAAAAAAAQAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAA=",
        "AAAAAAAAAAAAAAAKc2V0X2ZhdWNldAAAAAAAAQAAAAAAAAAGZmF1Y2V0AAAAAAfQAAAADEZhdWNldENvbmZpZwAAAAA=",
        "AAAAAAAAAClXaGVuIGEgcmVxdWVzdCBtYWRlIGF0IGBhdGAgd291bGQgc2V0dGxlLgAAAAAAAApzZXR0bGVzX2F0AAAAAAABAAAAAAAAAAJhdAAAAAAABgAAAAEAAAAG",
        "AAAAAAAAAAAAAAAMc2V0X3NjaGVkdWxlAAAAAQAAAAAAAAAIc2NoZWR1bGUAAAfQAAAACFNjaGVkdWxlAAAAAA==",
        "AAAAAAAAAQcqIGBmdW5kYCAtIHRoZSBmdW5kIHRva2VuIChhIFN0ZWxsYXIgQXNzZXQgQ29udHJhY3Qgd2hvc2UgYWRtaW4gbXVzdCBiZQpzZXQgdG8gdGhpcyBkZXNrIGFmdGVyIGRlcGxveW1lbnQpLgoqIGB1c2RjYCAtIHRoZSBjYXNoIHRoZSBmdW5kIHBheXMgcmVkZW1wdGlvbnMgaW4uCiogYGZlZWRgIC0gdGhlIGZ1bmQncyBTRVAtNDAgTkFWIGZlZWQuCiogYG1heF9uYXZfYWdlX3NlY3NgIC0gdGhlIGRlc2sgd2lsbCBub3Qgc3RyaWtlIG9uIGFuIG9sZGVyIHByaW50LgAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAcAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAEZnVuZAAAABMAAAAAAAAABHVzZGMAAAATAAAAAAAAAARmZWVkAAAAEwAAAAAAAAAIc2NoZWR1bGUAAAfQAAAACFNjaGVkdWxlAAAAAAAAABBtYXhfbmF2X2FnZV9zZWNzAAAABgAAAAAAAAAGZmF1Y2V0AAAAAAfQAAAADEZhdWNldENvbmZpZwAAAAA=",
        "AAAAAAAAAAAAAAANZmF1Y2V0X2NvbmZpZwAAAAAAAAAAAAABAAAH0AAAAAxGYXVjZXRDb25maWc=",
        "AAAAAAAAAHBUYWtlcyBgc2hhcmVzYCBiYWNrIGF0IHRoZSBsYXRlc3QgTkFWLiBUaGUgc2hhcmVzIGFyZSBidXJuZWQgbm93OyB0aGUKY2FzaCBpcyBvd2VkIHRvIGBvd25lcmAgZnJvbSBgc2V0dGxlc19hdGAuAAAAEnJlcXVlc3RfcmVkZW1wdGlvbgAAAAAAAgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAABAAAH0AAAAAZUaWNrZXQAAA==",
        "AAAAAgAAAAAAAAAAAAAACFNjaGVkdWxlAAAAAgAAAAEAAAAAAAAABldlZWtseQAAAAAAAQAAB9AAAAAMV2Vla2x5V2luZG93AAAAAQAAAAAAAAAFUmFwaWQAAAAAAAABAAAH0AAAAAtSYXBpZFdpbmRvdwA=",
        "AAAAAQAAAIVBIGNvbXByZXNzZWQgY2xvY2sgZm9yIGRlbW9zOiBhIHdpbmRvdyBvZiBgb3Blbl9zZWNzYCBhdCB0aGUgc3RhcnQgb2YKZXZlcnkgYHBlcmlvZF9zZWNzYCwgZWFjaCByZXF1ZXN0IHNldHRsaW5nIGBzZXR0bGVfc2Vjc2AgbGF0ZXIuAAAAAAAAAAAAAAtSYXBpZFdpbmRvdwAAAAADAAAAAAAAAAlvcGVuX3NlY3MAAAAAAAAGAAAAAAAAAAtwZXJpb2Rfc2VjcwAAAAAGAAAAAAAAAAtzZXR0bGVfc2VjcwAAAAAG",
        "AAAAAQAAAMBCdXNpbmVzcy1kYXkgd2luZG93LCB0aGUgd2F5IGEgVVMgbW9uZXktbWFya2V0IGZ1bmQgdGFrZXMgcmVkZW1wdGlvbnM6Ck1vbmRheSB0byBGcmlkYXkgYmV0d2VlbiB0d28gbG9jYWwgdGltZXMsIHNldHRsZWQgdGhlIG5leHQgYnVzaW5lc3MgZGF5CndoZW4gdGhlIHdpbmRvdyBvcGVucy4gSG9saWRheXMgYXJlIG5vdCBtb2RlbGxlZC4AAAAAAAAADFdlZWtseVdpbmRvdwAAAAMAAAAvU2Vjb25kcyBhZnRlciBsb2NhbCBtaWRuaWdodCB0aGUgd2luZG93IGNsb3Nlcy4AAAAACmNsb3NlX3NlY3MAAAAAAAQAAAAuU2Vjb25kcyBhZnRlciBsb2NhbCBtaWRuaWdodCB0aGUgd2luZG93IG9wZW5zLgAAAAAACW9wZW5fc2VjcwAAAAAAAAQAAABGTG9jYWwgdGltZSBtaW51cyBVVEMsIGluIHNlY29uZHMgKFVTIEVhc3Rlcm4gc3RhbmRhcmQgdGltZSBpcyAtMTgwMDApLgAAAAAAD3V0Y19vZmZzZXRfc2VjcwAAAAAH",
        "AAAAAQAAACtBIHJlZGVtcHRpb24gcmVxdWVzdCBoZWxkIGJ5IGEgZnVuZCdzIGRlc2suAAAAAAAAAAAGVGlja2V0AAAAAAAIAAAAAAAAAAdjbGFpbWVkAAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAANk5BViB0aGUgcmVxdWVzdCB3YXMgc3RydWNrIGF0LCBpbiB0aGUgZmVlZCdzIGRlY2ltYWxzLgAAAAAAA25hdgAAAAALAAAAAAAAAAVvd25lcgAAAAAAABMAAAAlQ2FzaCBvd2VkIGF0IHNldHRsZW1lbnQgKDcgZGVjaW1hbHMpLgAAAAAAAAZwYXlvdXQAAAAAAAsAAAAAAAAADHJlcXVlc3RlZF9hdAAAAAYAAAAAAAAACnNldHRsZXNfYXQAAAAAAAYAAAAjRnVuZCBzaGFyZXMgaGFuZGVkIGluICg3IGRlY2ltYWxzKS4AAAAABnNoYXJlcwAAAAAACw==",
        "AAAAAQAAAD9BIHJlZGVtcHRpb24gd2luZG93LCBgW29wZW5zX2F0LCBjbG9zZXNfYXQpYCBpbiBsZWRnZXIgc2Vjb25kcy4AAAAAAAAAAAZXaW5kb3cAAAAAAAIAAAAAAAAACWNsb3Nlc19hdAAAAAAAAAYAAAAAAAAACG9wZW5zX2F0AAAABg==" ]),
      options
    )
  }
  public readonly fromJSON = {
    fund: this.txFromJSON<string>,
        claim: this.txFromJSON<i128>,
        faucet: this.txFromJSON<i128>,
        ticket: this.txFromJSON<Option<Ticket>>,
        window: this.txFromJSON<Window>,
        approve: this.txFromJSON<null>,
        is_open: this.txFromJSON<boolean>,
        next_id: this.txFromJSON<u64>,
        reserve: this.txFromJSON<i128>,
        upgrade: this.txFromJSON<null>,
        schedule: this.txFromJSON<Schedule>,
        set_admin: this.txFromJSON<null>,
        set_faucet: this.txFromJSON<null>,
        settles_at: this.txFromJSON<u64>,
        set_schedule: this.txFromJSON<null>,
        faucet_config: this.txFromJSON<FaucetConfig>,
        request_redemption: this.txFromJSON<Ticket>
  }
}