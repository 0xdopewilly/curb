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
  1: {message:"NotPositive"},
  2: {message:"Slippage"},
  /**
   * The trade would take the whole reserve, or more.
   */
  3: {message:"TooLarge"},
  4: {message:"BadConfig"},
  5: {message:"MathOverflow"}
}




export interface Reserves {
  /**
 * Fund shares (7 decimals).
 */
fund: i128;
  /**
 * USDC (7 decimals).
 */
usdc: i128;
}

export interface Client {
  /**
   * Construct and simulate a buy transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Buys fund shares with `usdc_in` USDC.
   */
  buy: ({trader, usdc_in, min_shares}: {trader: string, usdc_in: i128, min_shares: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a sell transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sells `shares_in` fund shares for USDC.
   */
  sell: ({trader, shares_in, min_usdc}: {trader: string, shares_in: i128, min_usdc: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a spot transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * USDC per share at the current reserves, 14 decimals. Zero when empty.
   */
  spot: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  admin: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a reset transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Puts the reserves back to `fund` shares and `usdc` USDC, settling the
   * difference with the admin in both directions.
   */
  reset: ({fund_target, usdc_target}: {fund_target: i128, usdc_target: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a fee_bps transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  fee_bps: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a decimals transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  decimals: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a reserves transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  reserves: (options?: MethodOptions) => Promise<AssembledTransaction<Reserves>>

  /**
   * Construct and simulate a quote_buy transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Shares a `buy` of `usdc_in` would return.
   */
  quote_buy: ({usdc_in}: {usdc_in: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a quote_sell transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * USDC a `sell` of `shares_in` would return.
   */
  quote_sell: ({shares_in}: {shares_in: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a shares_to_raise transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The fewest shares a `sell` needs to raise at least `usdc_out`, or
   * `None` if the pair does not hold that much USDC.
   */
  shares_to_raise: ({usdc_out}: {usdc_out: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Option<i128>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admin, fund, usdc, fee_bps}: {admin: string, fund: string, usdc: string, fee_bps: u32},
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
    return ContractClient.deploy({admin, fund, usdc, fee_bps}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAABQAAAAAAAAALTm90UG9zaXRpdmUAAAAAAQAAAAAAAAAIU2xpcHBhZ2UAAAACAAAAMFRoZSB0cmFkZSB3b3VsZCB0YWtlIHRoZSB3aG9sZSByZXNlcnZlLCBvciBtb3JlLgAAAAhUb29MYXJnZQAAAAMAAAAAAAAACUJhZENvbmZpZwAAAAAAAAQAAAAAAAAADE1hdGhPdmVyZmxvdwAAAAU=",
        "AAAABQAAAAAAAAAAAAAABVJlc2V0AAAAAAAAAgAAAARwYWlyAAAABXJlc2V0AAAAAAAAAwAAAAAAAAAEZnVuZAAAAAsAAAAAAAAAAAAAAAR1c2RjAAAACwAAAAAAAAAAAAAABHNwb3QAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAAB1N3YXBwZWQAAAAAAgAAAARwYWlyAAAABHN3YXAAAAAFAAAAAAAAAAZ0cmFkZXIAAAAAABMAAAABAAAAMlRydWUgd2hlbiB0aGUgdHJhZGVyIGJvdWdodCBmdW5kIHNoYXJlcyB3aXRoIFVTREMuAAAAAAADYnV5AAAAAAEAAAAAAAAAAAAAAAlhbW91bnRfaW4AAAAAAAALAAAAAAAAAAAAAAAKYW1vdW50X291dAAAAAAACwAAAAAAAAAoU3BvdCBwcmljZSBhZnRlciB0aGUgdHJhZGUsIDE0IGRlY2ltYWxzLgAAAARzcG90AAAACwAAAAAAAAAC",
        "AAAAAQAAAAAAAAAAAAAACFJlc2VydmVzAAAAAgAAABlGdW5kIHNoYXJlcyAoNyBkZWNpbWFscykuAAAAAAAABGZ1bmQAAAALAAAAElVTREMgKDcgZGVjaW1hbHMpLgAAAAAABHVzZGMAAAAL",
        "AAAAAAAAACVCdXlzIGZ1bmQgc2hhcmVzIHdpdGggYHVzZGNfaW5gIFVTREMuAAAAAAAAA2J1eQAAAAADAAAAAAAAAAZ0cmFkZXIAAAAAABMAAAAAAAAAB3VzZGNfaW4AAAAACwAAAAAAAAAKbWluX3NoYXJlcwAAAAAACwAAAAEAAAAL",
        "AAAAAAAAACdTZWxscyBgc2hhcmVzX2luYCBmdW5kIHNoYXJlcyBmb3IgVVNEQy4AAAAABHNlbGwAAAADAAAAAAAAAAZ0cmFkZXIAAAAAABMAAAAAAAAACXNoYXJlc19pbgAAAAAAAAsAAAAAAAAACG1pbl91c2RjAAAACwAAAAEAAAAL",
        "AAAAAAAAAEVVU0RDIHBlciBzaGFyZSBhdCB0aGUgY3VycmVudCByZXNlcnZlcywgMTQgZGVjaW1hbHMuIFplcm8gd2hlbiBlbXB0eS4AAAAAAAAEc3BvdAAAAAAAAAABAAAACw==",
        "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAAHNQdXRzIHRoZSByZXNlcnZlcyBiYWNrIHRvIGBmdW5kYCBzaGFyZXMgYW5kIGB1c2RjYCBVU0RDLCBzZXR0bGluZyB0aGUKZGlmZmVyZW5jZSB3aXRoIHRoZSBhZG1pbiBpbiBib3RoIGRpcmVjdGlvbnMuAAAAAAVyZXNldAAAAAAAAAIAAAAAAAAAC2Z1bmRfdGFyZ2V0AAAAAAsAAAAAAAAAC3VzZGNfdGFyZ2V0AAAAAAsAAAAA",
        "AAAAAAAAAAAAAAAHZmVlX2JwcwAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAAAAAAAIZGVjaW1hbHMAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAAAAAAAIcmVzZXJ2ZXMAAAAAAAAAAQAAB9AAAAAIUmVzZXJ2ZXM=",
        "AAAAAAAAAClTaGFyZXMgYSBgYnV5YCBvZiBgdXNkY19pbmAgd291bGQgcmV0dXJuLgAAAAAAAAlxdW90ZV9idXkAAAAAAAABAAAAAAAAAAd1c2RjX2luAAAAAAsAAAABAAAACw==",
        "AAAAAAAAACpVU0RDIGEgYHNlbGxgIG9mIGBzaGFyZXNfaW5gIHdvdWxkIHJldHVybi4AAAAAAApxdW90ZV9zZWxsAAAAAAABAAAAAAAAAAlzaGFyZXNfaW4AAAAAAAALAAAAAQAAAAs=",
        "AAAAAAAAAHRgZmVlX2Jwc2AgaXMgY2hhcmdlZCBvbiB0aGUgYW1vdW50IGluIGFuZCBzdGF5cyBpbiB0aGUgcG9vbC4gVGhlIHBhaXIKc3RhcnRzIGVtcHR5OyB0aGUgYWRtaW4gc2VlZHMgaXQgd2l0aCBgcmVzZXRgLgAAAA1fX2NvbnN0cnVjdG9yAAAAAAAABAAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAARmdW5kAAAAEwAAAAAAAAAEdXNkYwAAABMAAAAAAAAAB2ZlZV9icHMAAAAABAAAAAA=",
        "AAAAAAAAAHJUaGUgZmV3ZXN0IHNoYXJlcyBhIGBzZWxsYCBuZWVkcyB0byByYWlzZSBhdCBsZWFzdCBgdXNkY19vdXRgLCBvcgpgTm9uZWAgaWYgdGhlIHBhaXIgZG9lcyBub3QgaG9sZCB0aGF0IG11Y2ggVVNEQy4AAAAAAA9zaGFyZXNfdG9fcmFpc2UAAAAAAQAAAAAAAAAIdXNkY19vdXQAAAALAAAAAQAAA+gAAAAL" ]),
      options
    )
  }
  public readonly fromJSON = {
    buy: this.txFromJSON<i128>,
        sell: this.txFromJSON<i128>,
        spot: this.txFromJSON<i128>,
        admin: this.txFromJSON<string>,
        reset: this.txFromJSON<null>,
        fee_bps: this.txFromJSON<u32>,
        decimals: this.txFromJSON<u32>,
        reserves: this.txFromJSON<Reserves>,
        quote_buy: this.txFromJSON<i128>,
        quote_sell: this.txFromJSON<i128>,
        shares_to_raise: this.txFromJSON<Option<i128>>
  }
}