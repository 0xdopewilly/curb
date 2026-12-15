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





export interface Loan {
  collateral: i128;
  /**
 * Debt including interest up to now.
 */
debt: i128;
  /**
 * `limit / debt` in basis points; below 10,000 the loan can be
 * liquidated. `u32::MAX` with no debt.
 */
health_bps: u32;
  /**
 * Largest debt the collateral allows: `value * collateral_factor`.
 */
limit: i128;
  liquidatable: boolean;
  /**
 * Collateral at the current price.
 */
value: i128;
}

export const Errors = {
  1: {message:"NotPositive"},
  /**
   * The loan would be larger than the collateral allows.
   */
  2: {message:"OverLimit"},
  /**
   * The loan is within its limit.
   */
  3: {message:"NotLiquidatable"},
  /**
   * The price source cannot be used right now (for Curb: the pool's
   * pre-flight is not Go).
   */
  4: {message:"PriceHalted"},
  /**
   * The market does not hold that much USDC.
   */
  5: {message:"ReserveShort"},
  6: {message:"BadConfig"},
  7: {message:"MathOverflow"},
  /**
   * The sale of collateral failed (for Curb: the pool could not pay).
   */
  8: {message:"SaleFailed"},
  9: {message:"NotEnoughCollateral"}
}


/**
 * The price the market would use now.
 */
export interface Price {
  decimals: u32;
  /**
 * USDC per fund share, with `decimals` decimals.
 */
price: i128;
  /**
 * False when the market will not lend or liquidate on this price.
 */
usable: boolean;
  /**
 * For Curb, the pool's pre-flight verdict (0 = Go). Always 0 for a pair.
 */
verdict: u32;
}


export interface Config {
  admin: string;
  fund: string;
  params: Params;
  pricing: Pricing;
  usdc: string;
}


export interface Params {
  /**
 * A loan may be at most this share of the collateral's value. Past it,
 * anyone may liquidate.
 */
collateral_factor_bps: u32;
  /**
 * Paid to whoever liquidates, as a share of the debt, out of the sale.
 */
liquidation_bonus_bps: u32;
  /**
 * Simple yearly interest on debt, compounded whenever a loan is touched.
 */
rate_bps: u32;
}


/**
 * Where the market gets its price and where it sells collateral.
 */
export type Pricing = {tag: "Dex", values: readonly [string]} | {tag: "Curb", values: readonly [string]};









/**
 * What one liquidation did.
 */
export interface Liquidation {
  /**
 * Debt the sale could not cover.
 */
bad_debt: i128;
  /**
 * Paid to the liquidator.
 */
bonus: i128;
  /**
 * USDC the sale raised.
 */
proceeds: i128;
  /**
 * Paid back to the borrower.
 */
refund: i128;
  repaid: i128;
  shares_sold: i128;
}


export interface MarketState {
  /**
 * Debt that liquidations could not recover.
 */
bad_debt: i128;
  /**
 * Debt outstanding, as of each loan's last update.
 */
owed: i128;
  price: Price;
  /**
 * USDC the market holds and can lend.
 */
reserve: i128;
}

export interface Client {
  /**
   * Construct and simulate a loan transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  loan: ({borrower}: {borrower: string}, options?: MethodOptions) => Promise<AssembledTransaction<Loan>>

  /**
   * Construct and simulate a cover transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pays down up to `amount` of the market's bad debt from `from`, which
   * returns that USDC to the reserve. Returns what was covered.
   */
  cover: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a price transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  price: (options?: MethodOptions) => Promise<AssembledTransaction<Price>>

  /**
   * Construct and simulate a repay transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pays down up to `amount` of `borrower`'s debt from `payer`. Returns
   * what was repaid. Always allowed, whatever the price.
   */
  repay: ({payer, borrower, amount}: {payer: string, borrower: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a state transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  state: (options?: MethodOptions) => Promise<AssembledTransaction<MarketState>>

  /**
   * Construct and simulate a borrow transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Borrows `amount` USDC against the borrower's collateral.
   */
  borrow: ({borrower, amount}: {borrower: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  config: (options?: MethodOptions) => Promise<AssembledTransaction<Config>>

  /**
   * Construct and simulate a supply transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Adds `amount` USDC to what the market can lend. Anyone may supply;
   * there are no lender shares in this demo.
   */
  supply: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a deposit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Posts `shares` fund shares as collateral.
   */
  deposit: ({borrower, shares}: {borrower: string, shares: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a reclaim transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Takes `amount` USDC out of the reserve to the admin.
   */
  reclaim: ({amount}: {amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Takes `shares` of collateral back. With debt outstanding, the loan
   * must stay within its limit at a usable price.
   */
  withdraw: ({borrower, shares}: {borrower: string, shares: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a liquidate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Anyone may call this on a loan past its limit. The market sells just
   * enough collateral to repay the debt and pay `liquidator` its bonus,
   * gives any change back to the borrower, and leaves them the rest of
   * their shares. If even all the collateral does not cover the debt, the
   * shortfall is booked as bad debt.
   */
  liquidate: ({liquidator, borrower}: {liquidator: string, borrower: string}, options?: MethodOptions) => Promise<AssembledTransaction<Liquidation>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admin, usdc, fund, pricing, params}: {admin: string, usdc: string, fund: string, pricing: Pricing, params: Params},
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
    return ContractClient.deploy({admin, usdc, fund, pricing, params}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAAAAAAAAAAAABExvYW4AAAAGAAAAAAAAAApjb2xsYXRlcmFsAAAAAAALAAAAIkRlYnQgaW5jbHVkaW5nIGludGVyZXN0IHVwIHRvIG5vdy4AAAAAAARkZWJ0AAAACwAAAGFgbGltaXQgLyBkZWJ0YCBpbiBiYXNpcyBwb2ludHM7IGJlbG93IDEwLDAwMCB0aGUgbG9hbiBjYW4gYmUKbGlxdWlkYXRlZC4gYHUzMjo6TUFYYCB3aXRoIG5vIGRlYnQuAAAAAAAACmhlYWx0aF9icHMAAAAAAAQAAABATGFyZ2VzdCBkZWJ0IHRoZSBjb2xsYXRlcmFsIGFsbG93czogYHZhbHVlICogY29sbGF0ZXJhbF9mYWN0b3JgLgAAAAVsaW1pdAAAAAAAAAsAAAAAAAAADGxpcXVpZGF0YWJsZQAAAAEAAAAgQ29sbGF0ZXJhbCBhdCB0aGUgY3VycmVudCBwcmljZS4AAAAFdmFsdWUAAAAAAAAL",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAACQAAAAAAAAALTm90UG9zaXRpdmUAAAAAAQAAADRUaGUgbG9hbiB3b3VsZCBiZSBsYXJnZXIgdGhhbiB0aGUgY29sbGF0ZXJhbCBhbGxvd3MuAAAACU92ZXJMaW1pdAAAAAAAAAIAAAAdVGhlIGxvYW4gaXMgd2l0aGluIGl0cyBsaW1pdC4AAAAAAAAPTm90TGlxdWlkYXRhYmxlAAAAAAMAAABWVGhlIHByaWNlIHNvdXJjZSBjYW5ub3QgYmUgdXNlZCByaWdodCBub3cgKGZvciBDdXJiOiB0aGUgcG9vbCdzCnByZS1mbGlnaHQgaXMgbm90IEdvKS4AAAAAAAtQcmljZUhhbHRlZAAAAAAEAAAAKFRoZSBtYXJrZXQgZG9lcyBub3QgaG9sZCB0aGF0IG11Y2ggVVNEQy4AAAAMUmVzZXJ2ZVNob3J0AAAABQAAAAAAAAAJQmFkQ29uZmlnAAAAAAAABgAAAAAAAAAMTWF0aE92ZXJmbG93AAAABwAAAEFUaGUgc2FsZSBvZiBjb2xsYXRlcmFsIGZhaWxlZCAoZm9yIEN1cmI6IHRoZSBwb29sIGNvdWxkIG5vdCBwYXkpLgAAAAAAAApTYWxlRmFpbGVkAAAAAAAIAAAAAAAAABNOb3RFbm91Z2hDb2xsYXRlcmFsAAAAAAk=",
        "AAAAAQAAACNUaGUgcHJpY2UgdGhlIG1hcmtldCB3b3VsZCB1c2Ugbm93LgAAAAAAAAAABVByaWNlAAAAAAAABAAAAAAAAAAIZGVjaW1hbHMAAAAEAAAALlVTREMgcGVyIGZ1bmQgc2hhcmUsIHdpdGggYGRlY2ltYWxzYCBkZWNpbWFscy4AAAAAAAVwcmljZQAAAAAAAAsAAAA/RmFsc2Ugd2hlbiB0aGUgbWFya2V0IHdpbGwgbm90IGxlbmQgb3IgbGlxdWlkYXRlIG9uIHRoaXMgcHJpY2UuAAAAAAZ1c2FibGUAAAAAAAEAAABGRm9yIEN1cmIsIHRoZSBwb29sJ3MgcHJlLWZsaWdodCB2ZXJkaWN0ICgwID0gR28pLiBBbHdheXMgMCBmb3IgYSBwYWlyLgAAAAAAB3ZlcmRpY3QAAAAABA==",
        "AAAAAQAAAAAAAAAAAAAABkNvbmZpZwAAAAAABQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAARmdW5kAAAAEwAAAAAAAAAGcGFyYW1zAAAAAAfQAAAABlBhcmFtcwAAAAAAAAAAAAdwcmljaW5nAAAAB9AAAAAHUHJpY2luZwAAAAAAAAAABHVzZGMAAAAT",
        "AAAAAQAAAAAAAAAAAAAABlBhcmFtcwAAAAAAAwAAAFpBIGxvYW4gbWF5IGJlIGF0IG1vc3QgdGhpcyBzaGFyZSBvZiB0aGUgY29sbGF0ZXJhbCdzIHZhbHVlLiBQYXN0IGl0LAphbnlvbmUgbWF5IGxpcXVpZGF0ZS4AAAAAABVjb2xsYXRlcmFsX2ZhY3Rvcl9icHMAAAAAAAAEAAAARFBhaWQgdG8gd2hvZXZlciBsaXF1aWRhdGVzLCBhcyBhIHNoYXJlIG9mIHRoZSBkZWJ0LCBvdXQgb2YgdGhlIHNhbGUuAAAAFWxpcXVpZGF0aW9uX2JvbnVzX2JwcwAAAAAAAAQAAABGU2ltcGxlIHllYXJseSBpbnRlcmVzdCBvbiBkZWJ0LCBjb21wb3VuZGVkIHdoZW5ldmVyIGEgbG9hbiBpcyB0b3VjaGVkLgAAAAAACHJhdGVfYnBzAAAABA==",
        "AAAABQAAAAAAAAAAAAAABlJlcGFpZAAAAAAAAgAAAAZtYXJrZXQAAAAAAAVyZXBheQAAAAAAAAMAAAAAAAAACGJvcnJvd2VyAAAAEwAAAAEAAAAAAAAABXBheWVyAAAAAAAAEwAAAAAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAAAgAAAD5XaGVyZSB0aGUgbWFya2V0IGdldHMgaXRzIHByaWNlIGFuZCB3aGVyZSBpdCBzZWxscyBjb2xsYXRlcmFsLgAAAAAAAAAAAAdQcmljaW5nAAAAAAIAAAABAAAAQEEgdHJhZGluZyBwYWlyOiBzcG90IHByaWNlLCBhbmQgbGlxdWlkYXRpb25zIHNlbGwgaW50byB0aGUgcGFpci4AAAADRGV4AAAAAAEAAAATAAAAAQAAAExBIEN1cmIgcG9vbDogTkFWIGJlaGluZCB0aGUgcG9vbCdzIGd1YXJkLCBhbmQgbGlxdWlkYXRpb25zIGV4aXQgdG8KdGhlIHBvb2wuAAAABEN1cmIAAAABAAAAEw==",
        "AAAABQAAAAAAAAAAAAAAB0NvdmVyZWQAAAAAAgAAAAZtYXJrZXQAAAAAAAVjb3ZlcgAAAAAAAAIAAAAAAAAABGZyb20AAAATAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAACEJvcnJvd2VkAAAAAgAAAAZtYXJrZXQAAAAAAAZib3Jyb3cAAAAAAAMAAAAAAAAACGJvcnJvd2VyAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAjUHJpY2UgdGhlIGxvYW4gd2FzIGNoZWNrZWQgYWdhaW5zdC4AAAAABXByaWNlAAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACFN1cHBsaWVkAAAAAgAAAAZtYXJrZXQAAAAAAAZzdXBwbHkAAAAAAAIAAAAAAAAABGZyb20AAAATAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAACURlcG9zaXRlZAAAAAAAAAIAAAAGbWFya2V0AAAAAAAHZGVwb3NpdAAAAAACAAAAAAAAAAhib3Jyb3dlcgAAABMAAAABAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAACVJlY2xhaW1lZAAAAAAAAAIAAAAGbWFya2V0AAAAAAAHcmVjbGFpbQAAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAACVdpdGhkcmF3bgAAAAAAAAIAAAAGbWFya2V0AAAAAAAId2l0aGRyYXcAAAACAAAAAAAAAAhib3Jyb3dlcgAAABMAAAABAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAACkxpcXVpZGF0ZWQAAAAAAAIAAAAGbWFya2V0AAAAAAAJbGlxdWlkYXRlAAAAAAAACAAAAAAAAAAIYm9ycm93ZXIAAAATAAAAAQAAAAAAAAAKbGlxdWlkYXRvcgAAAAAAEwAAAAAAAAAAAAAAC3NoYXJlc19zb2xkAAAAAAsAAAAAAAAAAAAAAAhwcm9jZWVkcwAAAAsAAAAAAAAAAAAAAAZyZXBhaWQAAAAAAAsAAAAAAAAAAAAAAAVib251cwAAAAAAAAsAAAAAAAAAAAAAAAZyZWZ1bmQAAAAAAAsAAAAAAAAAAAAAAAhiYWRfZGVidAAAAAsAAAAAAAAAAg==",
        "AAAAAQAAABlXaGF0IG9uZSBsaXF1aWRhdGlvbiBkaWQuAAAAAAAAAAAAAAtMaXF1aWRhdGlvbgAAAAAGAAAAHkRlYnQgdGhlIHNhbGUgY291bGQgbm90IGNvdmVyLgAAAAAACGJhZF9kZWJ0AAAACwAAABdQYWlkIHRvIHRoZSBsaXF1aWRhdG9yLgAAAAAFYm9udXMAAAAAAAALAAAAFVVTREMgdGhlIHNhbGUgcmFpc2VkLgAAAAAAAAhwcm9jZWVkcwAAAAsAAAAaUGFpZCBiYWNrIHRvIHRoZSBib3Jyb3dlci4AAAAAAAZyZWZ1bmQAAAAAAAsAAAAAAAAABnJlcGFpZAAAAAAACwAAAAAAAAALc2hhcmVzX3NvbGQAAAAACw==",
        "AAAAAQAAAAAAAAAAAAAAC01hcmtldFN0YXRlAAAAAAQAAAApRGVidCB0aGF0IGxpcXVpZGF0aW9ucyBjb3VsZCBub3QgcmVjb3Zlci4AAAAAAAAIYmFkX2RlYnQAAAALAAAAMERlYnQgb3V0c3RhbmRpbmcsIGFzIG9mIGVhY2ggbG9hbidzIGxhc3QgdXBkYXRlLgAAAARvd2VkAAAACwAAAAAAAAAFcHJpY2UAAAAAAAfQAAAABVByaWNlAAAAAAAAI1VTREMgdGhlIG1hcmtldCBob2xkcyBhbmQgY2FuIGxlbmQuAAAAAAdyZXNlcnZlAAAAAAs=",
        "AAAAAAAAAAAAAAAEbG9hbgAAAAEAAAAAAAAACGJvcnJvd2VyAAAAEwAAAAEAAAfQAAAABExvYW4=",
        "AAAAAAAAAIBQYXlzIGRvd24gdXAgdG8gYGFtb3VudGAgb2YgdGhlIG1hcmtldCdzIGJhZCBkZWJ0IGZyb20gYGZyb21gLCB3aGljaApyZXR1cm5zIHRoYXQgVVNEQyB0byB0aGUgcmVzZXJ2ZS4gUmV0dXJucyB3aGF0IHdhcyBjb3ZlcmVkLgAAAAVjb3ZlcgAAAAAAAAIAAAAAAAAABGZyb20AAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAACw==",
        "AAAAAAAAAAAAAAAFcHJpY2UAAAAAAAAAAAAAAQAAB9AAAAAFUHJpY2UAAAA=",
        "AAAAAAAAAHhQYXlzIGRvd24gdXAgdG8gYGFtb3VudGAgb2YgYGJvcnJvd2VyYCdzIGRlYnQgZnJvbSBgcGF5ZXJgLiBSZXR1cm5zCndoYXQgd2FzIHJlcGFpZC4gQWx3YXlzIGFsbG93ZWQsIHdoYXRldmVyIHRoZSBwcmljZS4AAAAFcmVwYXkAAAAAAAADAAAAAAAAAAVwYXllcgAAAAAAABMAAAAAAAAACGJvcnJvd2VyAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAAAs=",
        "AAAAAAAAAAAAAAAFc3RhdGUAAAAAAAAAAAAAAQAAB9AAAAALTWFya2V0U3RhdGUA",
        "AAAAAAAAADhCb3Jyb3dzIGBhbW91bnRgIFVTREMgYWdhaW5zdCB0aGUgYm9ycm93ZXIncyBjb2xsYXRlcmFsLgAAAAZib3Jyb3cAAAAAAAIAAAAAAAAACGJvcnJvd2VyAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAA==",
        "AAAAAAAAAAAAAAAGY29uZmlnAAAAAAAAAAAAAQAAB9AAAAAGQ29uZmlnAAA=",
        "AAAAAAAAAGtBZGRzIGBhbW91bnRgIFVTREMgdG8gd2hhdCB0aGUgbWFya2V0IGNhbiBsZW5kLiBBbnlvbmUgbWF5IHN1cHBseTsKdGhlcmUgYXJlIG5vIGxlbmRlciBzaGFyZXMgaW4gdGhpcyBkZW1vLgAAAAAGc3VwcGx5AAAAAAACAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAA==",
        "AAAAAAAAAClQb3N0cyBgc2hhcmVzYCBmdW5kIHNoYXJlcyBhcyBjb2xsYXRlcmFsLgAAAAAAAAdkZXBvc2l0AAAAAAIAAAAAAAAACGJvcnJvd2VyAAAAEwAAAAAAAAAGc2hhcmVzAAAAAAALAAAAAA==",
        "AAAAAAAAADRUYWtlcyBgYW1vdW50YCBVU0RDIG91dCBvZiB0aGUgcmVzZXJ2ZSB0byB0aGUgYWRtaW4uAAAAB3JlY2xhaW0AAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAA==",
        "AAAAAAAAAHBUYWtlcyBgc2hhcmVzYCBvZiBjb2xsYXRlcmFsIGJhY2suIFdpdGggZGVidCBvdXRzdGFuZGluZywgdGhlIGxvYW4KbXVzdCBzdGF5IHdpdGhpbiBpdHMgbGltaXQgYXQgYSB1c2FibGUgcHJpY2UuAAAACHdpdGhkcmF3AAAAAgAAAAAAAAAIYm9ycm93ZXIAAAATAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAAA",
        "AAAAAAAAATJBbnlvbmUgbWF5IGNhbGwgdGhpcyBvbiBhIGxvYW4gcGFzdCBpdHMgbGltaXQuIFRoZSBtYXJrZXQgc2VsbHMganVzdAplbm91Z2ggY29sbGF0ZXJhbCB0byByZXBheSB0aGUgZGVidCBhbmQgcGF5IGBsaXF1aWRhdG9yYCBpdHMgYm9udXMsCmdpdmVzIGFueSBjaGFuZ2UgYmFjayB0byB0aGUgYm9ycm93ZXIsIGFuZCBsZWF2ZXMgdGhlbSB0aGUgcmVzdCBvZgp0aGVpciBzaGFyZXMuIElmIGV2ZW4gYWxsIHRoZSBjb2xsYXRlcmFsIGRvZXMgbm90IGNvdmVyIHRoZSBkZWJ0LCB0aGUKc2hvcnRmYWxsIGlzIGJvb2tlZCBhcyBiYWQgZGVidC4AAAAAAAlsaXF1aWRhdGUAAAAAAAACAAAAAAAAAApsaXF1aWRhdG9yAAAAAAATAAAAAAAAAAhib3Jyb3dlcgAAABMAAAABAAAH0AAAAAtMaXF1aWRhdGlvbgA=",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAUAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAEdXNkYwAAABMAAAAAAAAABGZ1bmQAAAATAAAAAAAAAAdwcmljaW5nAAAAB9AAAAAHUHJpY2luZwAAAAAAAAAABnBhcmFtcwAAAAAH0AAAAAZQYXJhbXMAAAAAAAA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    loan: this.txFromJSON<Loan>,
        cover: this.txFromJSON<i128>,
        price: this.txFromJSON<Price>,
        repay: this.txFromJSON<i128>,
        state: this.txFromJSON<MarketState>,
        borrow: this.txFromJSON<null>,
        config: this.txFromJSON<Config>,
        supply: this.txFromJSON<null>,
        deposit: this.txFromJSON<null>,
        reclaim: this.txFromJSON<null>,
        withdraw: this.txFromJSON<null>,
        liquidate: this.txFromJSON<Liquidation>
  }
}