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
   * A NAV must be greater than zero.
   */
  1: {message:"NotPositive"},
  /**
   * The print is dated after the current ledger.
   */
  2: {message:"FromTheFuture"},
  /**
   * The print is not newer than the last one.
   */
  3: {message:"NotNewer"},
  /**
   * The print moved further from the last one than `max_step_bps` allows.
   */
  4: {message:"StepTooLarge"},
  /**
   * A configuration value is out of range.
   */
  5: {message:"BadConfig"}
}


/**
 * SEP-40 asset identifier.
 */
export type Asset = {tag: "Stellar", values: readonly [string]} | {tag: "Other", values: readonly [string]};


/**
 * SEP-40 price record. `price` is scaled by the feed's `decimals()`.
 */
export interface PriceData {
  price: i128;
  timestamp: u64;
}

export interface Client {
  /**
   * Construct and simulate a base transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  base: (options?: MethodOptions) => Promise<AssembledTransaction<Asset>>

  /**
   * Construct and simulate a admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  admin: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Number of prints recorded so far.
   */
  count: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a price transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The print in force at `timestamp`: the latest one dated at or before
   * it. A NAV holds until the next print replaces it.
   */
  price: ({asset, timestamp}: {asset: Asset, timestamp: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<PriceData>>>

  /**
   * Construct and simulate a assets transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  assets: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Asset>>>

  /**
   * Construct and simulate a prices transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Up to `records` prints, newest first.
   */
  prices: ({asset, records}: {asset: Asset, records: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Array<PriceData>>>>

  /**
   * Construct and simulate a publish transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Records a new NAV print. Only the publisher may call it.
   */
  publish: ({price, timestamp}: {price: i128, timestamp: u64}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  upgrade: ({wasm_hash}: {wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a decimals transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  decimals: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a lastprice transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  lastprice: ({asset}: {asset: Asset}, options?: MethodOptions) => Promise<AssembledTransaction<Option<PriceData>>>

  /**
   * Construct and simulate a publisher transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  publisher: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a set_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_admin: ({admin}: {admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a resolution transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  resolution: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a max_step_bps transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  max_step_bps: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a set_publisher transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_publisher: ({publisher}: {publisher: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_max_step_bps transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_max_step_bps: ({max_step_bps}: {max_step_bps: u32}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admin, publisher, base, asset, decimals, resolution, max_step_bps}: {admin: string, publisher: string, base: Asset, asset: Asset, decimals: u32, resolution: u32, max_step_bps: u32},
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
    return ContractClient.deploy({admin, publisher, base, asset, decimals, resolution, max_step_bps}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAABQAAACBBIE5BViBtdXN0IGJlIGdyZWF0ZXIgdGhhbiB6ZXJvLgAAAAtOb3RQb3NpdGl2ZQAAAAABAAAALFRoZSBwcmludCBpcyBkYXRlZCBhZnRlciB0aGUgY3VycmVudCBsZWRnZXIuAAAADUZyb21UaGVGdXR1cmUAAAAAAAACAAAAKVRoZSBwcmludCBpcyBub3QgbmV3ZXIgdGhhbiB0aGUgbGFzdCBvbmUuAAAAAAAACE5vdE5ld2VyAAAAAwAAAEVUaGUgcHJpbnQgbW92ZWQgZnVydGhlciBmcm9tIHRoZSBsYXN0IG9uZSB0aGFuIGBtYXhfc3RlcF9icHNgIGFsbG93cy4AAAAAAAAMU3RlcFRvb0xhcmdlAAAABAAAACZBIGNvbmZpZ3VyYXRpb24gdmFsdWUgaXMgb3V0IG9mIHJhbmdlLgAAAAAACUJhZENvbmZpZwAAAAAAAAU=",
        "AAAABQAAACFFbWl0dGVkIGZvciBldmVyeSBhY2NlcHRlZCBwcmludC4AAAAAAAAAAAAADE5hdlB1Ymxpc2hlZAAAAAEAAAADbmF2AAAAAAQAAAAAAAAABWFzc2V0AAAAAAAH0AAAAAVBc3NldAAAAAAAAAEAAAAAAAAABXByaWNlAAAAAAAACwAAAAAAAAAAAAAACXRpbWVzdGFtcAAAAAAAAAYAAAAAAAAAHlRoZSBwcmludCBpdCByZXBsYWNlZCwgaWYgYW55LgAAAAAACHByZXZpb3VzAAAD6AAAAAsAAAAAAAAAAg==",
        "AAAAAAAAAAAAAAAEYmFzZQAAAAAAAAABAAAH0AAAAAVBc3NldAAAAA==",
        "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAACFOdW1iZXIgb2YgcHJpbnRzIHJlY29yZGVkIHNvIGZhci4AAAAAAAAFY291bnQAAAAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAHZUaGUgcHJpbnQgaW4gZm9yY2UgYXQgYHRpbWVzdGFtcGA6IHRoZSBsYXRlc3Qgb25lIGRhdGVkIGF0IG9yIGJlZm9yZQppdC4gQSBOQVYgaG9sZHMgdW50aWwgdGhlIG5leHQgcHJpbnQgcmVwbGFjZXMgaXQuAAAAAAAFcHJpY2UAAAAAAAACAAAAAAAAAAVhc3NldAAAAAAAB9AAAAAFQXNzZXQAAAAAAAAAAAAACXRpbWVzdGFtcAAAAAAAAAYAAAABAAAD6AAAB9AAAAAJUHJpY2VEYXRhAAAA",
        "AAAAAAAAAAAAAAAGYXNzZXRzAAAAAAAAAAAAAQAAA+oAAAfQAAAABUFzc2V0AAAA",
        "AAAAAAAAACVVcCB0byBgcmVjb3Jkc2AgcHJpbnRzLCBuZXdlc3QgZmlyc3QuAAAAAAAABnByaWNlcwAAAAAAAgAAAAAAAAAFYXNzZXQAAAAAAAfQAAAABUFzc2V0AAAAAAAAAAAAAAdyZWNvcmRzAAAAAAQAAAABAAAD6AAAA+oAAAfQAAAACVByaWNlRGF0YQAAAA==",
        "AAAAAAAAADhSZWNvcmRzIGEgbmV3IE5BViBwcmludC4gT25seSB0aGUgcHVibGlzaGVyIG1heSBjYWxsIGl0LgAAAAdwdWJsaXNoAAAAAAIAAAAAAAAABXByaWNlAAAAAAAACwAAAAAAAAAJdGltZXN0YW1wAAAAAAAABgAAAAA=",
        "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAA=",
        "AAAAAAAAAAAAAAAIZGVjaW1hbHMAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAAAAAAAJbGFzdHByaWNlAAAAAAAAAQAAAAAAAAAFYXNzZXQAAAAAAAfQAAAABUFzc2V0AAAAAAAAAQAAA+gAAAfQAAAACVByaWNlRGF0YQAAAA==",
        "AAAAAAAAAAAAAAAJcHVibGlzaGVyAAAAAAAAAAAAAAEAAAAT",
        "AAAAAAAAAAAAAAAJc2V0X2FkbWluAAAAAAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAA==",
        "AAAAAAAAAAAAAAAKcmVzb2x1dGlvbgAAAAAAAAAAAAEAAAAE",
        "AAAAAAAAAAAAAAAMbWF4X3N0ZXBfYnBzAAAAAAAAAAEAAAAE",
        "AAAAAAAAAUgqIGBiYXNlYCAtIHRoZSBhc3NldCBwcmljZXMgYXJlIHF1b3RlZCBpbiAoVVNEQyBmb3IgYSBkb2xsYXIgZnVuZCkuCiogYGFzc2V0YCAtIHRoZSBmdW5kIHNoYXJlIHRoaXMgZmVlZCBwcmljZXMuCiogYGRlY2ltYWxzYCAtIHNjYWxlIG9mIGV2ZXJ5IHByaWNlLCBlLmcuIDE0IG1lYW5zIGAxLjA0MTJgIGlzCmAxMDRfMTIwXzAwMF8wMDBfMDAwYC4KKiBgcmVzb2x1dGlvbmAgLSBleHBlY3RlZCBzZWNvbmRzIGJldHdlZW4gcHJpbnRzICg4NjQwMCBmb3IgYSBkYWlseQpOQVYpLgoqIGBtYXhfc3RlcF9icHNgIC0gdGhlIGxhcmdlc3QgbW92ZSBvbmUgcHJpbnQgbWF5IG1ha2UuAAAADV9fY29uc3RydWN0b3IAAAAAAAAHAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAACXB1Ymxpc2hlcgAAAAAAABMAAAAAAAAABGJhc2UAAAfQAAAABUFzc2V0AAAAAAAAAAAAAAVhc3NldAAAAAAAB9AAAAAFQXNzZXQAAAAAAAAAAAAACGRlY2ltYWxzAAAABAAAAAAAAAAKcmVzb2x1dGlvbgAAAAAABAAAAAAAAAAMbWF4X3N0ZXBfYnBzAAAABAAAAAA=",
        "AAAAAAAAAAAAAAANc2V0X3B1Ymxpc2hlcgAAAAAAAAEAAAAAAAAACXB1Ymxpc2hlcgAAAAAAABMAAAAA",
        "AAAAAAAAAAAAAAAQc2V0X21heF9zdGVwX2JwcwAAAAEAAAAAAAAADG1heF9zdGVwX2JwcwAAAAQAAAAA",
        "AAAAAgAAABhTRVAtNDAgYXNzZXQgaWRlbnRpZmllci4AAAAAAAAABUFzc2V0AAAAAAAAAgAAAAEAAAAAAAAAB1N0ZWxsYXIAAAAAAQAAABMAAAABAAAAAAAAAAVPdGhlcgAAAAAAAAEAAAAR",
        "AAAAAQAAAEJTRVAtNDAgcHJpY2UgcmVjb3JkLiBgcHJpY2VgIGlzIHNjYWxlZCBieSB0aGUgZmVlZCdzIGBkZWNpbWFscygpYC4AAAAAAAAAAAAJUHJpY2VEYXRhAAAAAAAAAgAAAAAAAAAFcHJpY2UAAAAAAAALAAAAAAAAAAl0aW1lc3RhbXAAAAAAAAAG" ]),
      options
    )
  }
  public readonly fromJSON = {
    base: this.txFromJSON<Asset>,
        admin: this.txFromJSON<string>,
        count: this.txFromJSON<u32>,
        price: this.txFromJSON<Option<PriceData>>,
        assets: this.txFromJSON<Array<Asset>>,
        prices: this.txFromJSON<Option<Array<PriceData>>>,
        publish: this.txFromJSON<null>,
        upgrade: this.txFromJSON<null>,
        decimals: this.txFromJSON<u32>,
        lastprice: this.txFromJSON<Option<PriceData>>,
        publisher: this.txFromJSON<string>,
        set_admin: this.txFromJSON<null>,
        resolution: this.txFromJSON<u32>,
        max_step_bps: this.txFromJSON<u32>,
        set_publisher: this.txFromJSON<null>,
        set_max_step_bps: this.txFromJSON<null>
  }
}