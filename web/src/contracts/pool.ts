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
  /**
   * The NAV feed has no print for the fund.
   */
  2: {message:"NoNav"},
  /**
   * The latest NAV is older than `max_nav_age_secs`.
   */
  3: {message:"NavStale"},
  /**
   * The latest NAV moved more than `max_nav_move_bps` and has not been
   * acknowledged.
   */
  4: {message:"NavMoved"},
  /**
   * The admin has paused exits and deposits.
   */
  5: {message:"Paused"},
  /**
   * The amount out is below the caller's minimum.
   */
  6: {message:"Slippage"},
  /**
   * The pool does not hold enough free USDC.
   */
  7: {message:"InsufficientLiquidity"},
  /**
   * The deposit is too small to mint a pool share.
   */
  8: {message:"ZeroShares"},
  9: {message:"BadConfig"},
  10: {message:"MathOverflow"}
}


/**
 * Limits on the NAV the pool will trade on.
 */
export interface Guard {
  max_nav_age_secs: u64;
  max_nav_move_bps: u32;
}


export interface Quote {
  fee: i128;
  fee_ppm: u32;
  gross: i128;
  /**
 * Whether the pool holds enough free USDC to pay `out` now.
 */
liquid: boolean;
  nav: i128;
  out: i128;
  shares: i128;
  utilization_after_bps: u32;
  verdict: Verdict;
}


export interface Config {
  admin: string;
  desk: string;
  feed: string;
  fund: string;
  usdc: string;
}


/**
 * The pre-flight verdict, in the order it is checked.
 */
export enum Verdict {
  Go = 0,
  Paused = 1,
  NoNav = 2,
  Stale = 3,
  Moved = 4,
}


/**
 * The pool's balance sheet. Values are in USDC (7 decimals).
 */
export interface PoolState {
  /**
 * Fee for a vanishingly small exit right now.
 */
fee_ppm_now: u32;
  free_usdc: i128;
  /**
 * Fund shares bought and not yet handed to the desk.
 */
held_shares: i128;
  held_value: i128;
  /**
 * Cash the desk owes on open redemption tickets.
 */
in_flight: i128;
  open_tickets: u32;
  paused: boolean;
  /**
 * Pool shares outstanding.
 */
supply: i128;
  total_assets: i128;
  utilization_bps: u32;
}


/**
 * Everything the go / no-go panel shows.
 */
export interface Preflight {
  /**
 * Whether the admin acknowledged the latest print.
 */
acknowledged: boolean;
  guard: Guard;
  move_bps: u32;
  /**
 * Latest NAV (0 if there is none).
 */
nav: i128;
  nav_age_secs: u64;
  nav_timestamp: u64;
  /**
 * The print before it (0 if there is none).
 */
previous_nav: i128;
  verdict: Verdict;
}







export interface CrankReport {
  collected: i128;
  /**
 * Tickets settled and collected in this call.
 */
settled: u32;
  submitted_shares: i128;
  /**
 * Ticket opened in this call (0 if none).
 */
submitted_ticket: u64;
}



/**
 * Exit fee as a function of utilization `u` (0 to 1):
 * `fee_bps = base_bps + slope_bps * u^2`.
 * 
 * The quadratic keeps exits cheap while the pool is liquid and makes the
 * last dollars of liquidity expensive, which is when lenders are taking the
 * most risk and when new lenders should be paid to arrive.
 */
export interface FeeCurve {
  base_bps: u32;
  slope_bps: u32;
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






export const FungibleTokenError = {
  /**
   * Indicates an error related to the current balance of account from which
   * tokens are expected to be transferred.
   */
  100: {message:"InsufficientBalance"},
  /**
   * Indicates a failure with the allowance mechanism when a given spender
   * doesn't have enough allowance.
   */
  101: {message:"InsufficientAllowance"},
  /**
   * Indicates an invalid value for `live_until_ledger` when setting an
   * allowance.
   */
  102: {message:"InvalidLiveUntilLedger"},
  /**
   * Indicates an error when an input that must be >= 0
   */
  103: {message:"LessThanZero"},
  /**
   * Indicates an overflow or underflow in an arithmetic operation
   */
  104: {message:"MathOverflow"},
  /**
   * Indicates access to uninitialized metadata
   */
  105: {message:"UnsetMetadata"},
  /**
   * Indicates that the operation would have caused `total_supply` to exceed
   * the `cap`.
   */
  106: {message:"ExceededCap"},
  /**
   * Indicates the supplied `cap` is not a valid cap value.
   */
  107: {message:"InvalidCap"},
  /**
   * Indicates the Cap was not set.
   */
  108: {message:"CapNotSet"},
  /**
   * Indicates the SAC address was not set.
   */
  109: {message:"SACNotSet"},
  /**
   * Indicates a SAC address different than expected.
   */
  110: {message:"SACAddressMismatch"},
  /**
   * Indicates a missing function parameter in the SAC contract context.
   */
  111: {message:"SACMissingFnParam"},
  /**
   * Indicates an invalid function parameter in the SAC contract context.
   */
  112: {message:"SACInvalidFnParam"},
  /**
   * The user is not allowed to perform this operation
   */
  113: {message:"UserNotAllowed"},
  /**
   * The user is blocked and cannot perform this operation
   */
  114: {message:"UserBlocked"}
}

export interface Client {
  /**
   * Construct and simulate a burn transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Destroys `amount` of tokens from `from`. For supply-aware contract
   * types (e.g. [`crate::fungible::total_supply::TotalSupply`]), the total
   * supply is updated accordingly.
   * 
   * # Arguments
   * 
   * * `e` - Access to the Soroban environment.
   * * `from` - The account whose tokens are destroyed.
   * * `amount` - The amount of tokens to burn.
   * 
   * # Errors
   * 
   * * [`crate::fungible::FungibleTokenError::InsufficientBalance`] - When
   * attempting to burn more tokens than `from` current balance.
   * * [`crate::fungible::FungibleTokenError::LessThanZero`] - When `amount <
   * 0`.
   * 
   * # Events
   * 
   * * topics - `["burn", from: Address]`
   * * data - `[amount: i128]`
   */
  burn: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a exit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sells `shares` of the fund to the pool at NAV minus the exit fee and
   * pays the USDC to `holder` at once. Fails if the pre-flight is not
   * `Go`, if the pool cannot pay, or if the payout is below `min_out`.
   */
  exit: ({holder, shares, min_out}: {holder: string, shares: i128, min_out: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a name transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the name for this token.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   */
  name: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a crank transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Anyone may call this. Collects every redemption that has settled,
   * then, if the desk's window is open, hands it all the fund shares the
   * pool holds.
   */
  crank: (options?: MethodOptions) => Promise<AssembledTransaction<CrankReport>>

  /**
   * Construct and simulate a guard transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  guard: (options?: MethodOptions) => Promise<AssembledTransaction<Guard>>

  /**
   * Construct and simulate a quote transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Prices an exit of `shares` without making it.
   */
  quote: ({shares}: {shares: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Quote>>

  /**
   * Construct and simulate a state transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  state: (options?: MethodOptions) => Promise<AssembledTransaction<PoolState>>

  /**
   * Construct and simulate a config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  config: (options?: MethodOptions) => Promise<AssembledTransaction<Config>>

  /**
   * Construct and simulate a symbol transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the symbol for this token.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   */
  symbol: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a approve transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets the amount of tokens a `spender` is allowed to spend on behalf of
   * an `owner`. Overrides any existing allowance set between `spender` and
   * `owner`.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `owner` - The address holding the tokens.
   * * `spender` - The address authorized to spend the tokens.
   * * `amount` - The amount of tokens made available to `spender`.
   * * `live_until_ledger` - The ledger number at which the allowance
   * expires.
   * 
   * # Errors
   * 
   * * [`FungibleTokenError::InvalidLiveUntilLedger`] - Occurs when
   * attempting to set `live_until_ledger` that is less than the current
   * ledger number and greater than `0`.
   * * [`FungibleTokenError::LessThanZero`] - Occurs when `amount < 0`.
   * 
   * # Events
   * 
   * * topics - `["approve", owner: Address, spender: Address]`
   * * data - `[amount: i128, live_until_ledger: u32]`
   */
  approve: ({owner, spender, amount, live_until_ledger}: {owner: string, spender: string, amount: i128, live_until_ledger: u32}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a balance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the amount of tokens held by `account`.
   * 
   * # Arguments
   * 
   * * `e` - Access to the Soroban environment.
   * * `account` - The address for which the balance is being queried.
   */
  balance: ({account}: {account: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a deposit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Deposits `assets` USDC and mints pool shares to `lender`.
   */
  deposit: ({lender, assets, min_shares}: {lender: string, assets: i128, min_shares: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a tickets transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The pool's open redemption tickets, as the desk records them.
   */
  tickets: (options?: MethodOptions) => Promise<AssembledTransaction<Array<Ticket>>>

  /**
   * Construct and simulate a upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  upgrade: ({wasm_hash}: {wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a decimals transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the number of decimals used to represent amounts of this token.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   */
  decimals: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Transfers `amount` of tokens from `from` to `to`.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `from` - The address holding the tokens.
   * * `to` - The address receiving the transferred tokens.
   * * `amount` - The amount of tokens to be transferred.
   * 
   * # Errors
   * 
   * * [`FungibleTokenError::InsufficientBalance`] - When attempting to
   * transfer more tokens than `from` current balance.
   * * [`FungibleTokenError::LessThanZero`] - When `amount < 0`.
   * 
   * # Events
   * 
   * * topics - `["transfer", from: Address, to: Address]`
   * * data - `amount: i128` (when `to` has no muxed ID)
   * * data - `{to_muxed_id: Option<u64>, amount: i128}` (when `to` has a
   * muxed ID)
   */
  transfer: ({from, to, amount}: {from: string, to: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Burns `shares` pool shares and pays their value in USDC. Only free
   * USDC can leave: cash tied up in fund shares comes back as the desk
   * settles. Allowed while paused, so lenders are never locked in.
   */
  withdraw: ({lender, shares, min_assets}: {lender: string, shares: i128, min_assets: i128}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a allowance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the amount of tokens a `spender` is allowed to spend on behalf
   * of an `owner`.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `owner` - The address holding the tokens.
   * * `spender` - The address authorized to spend the tokens.
   */
  allowance: ({owner, spender}: {owner: string, spender: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a burn_from transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Destroys `amount` of tokens from `from`. For supply-aware contract
   * types (e.g. [`crate::fungible::total_supply::TotalSupply`]), the total
   * supply is updated accordingly.
   * 
   * # Arguments
   * 
   * * `e` - Access to the Soroban environment.
   * * `spender` - The address authorized to burn the tokens.
   * * `from` - The account whose tokens are destroyed.
   * * `amount` - The amount of tokens to burn.
   * 
   * # Errors
   * 
   * * [`crate::fungible::FungibleTokenError::InsufficientBalance`] - When
   * attempting to burn more tokens than `from` current balance.
   * * [`crate::fungible::FungibleTokenError::InsufficientAllowance`] - When
   * attempting to burn more tokens than `from` allowance.
   * * [`crate::fungible::FungibleTokenError::LessThanZero`] - When `amount <
   * 0`.
   * 
   * # Events
   * 
   * * topics - `["burn", from: Address]`
   * * data - `[amount: i128]`
   */
  burn_from: ({spender, from, amount}: {spender: string, from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a fee_curve transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  fee_curve: (options?: MethodOptions) => Promise<AssembledTransaction<FeeCurve>>

  /**
   * Construct and simulate a preflight transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  preflight: (options?: MethodOptions) => Promise<AssembledTransaction<Preflight>>

  /**
   * Construct and simulate a set_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_admin: ({admin}: {admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_guard transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_guard: ({guard}: {guard: Guard}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_paused: ({paused}: {paused: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a total_supply transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the total amount of tokens in circulation.
   * 
   * # Arguments
   * 
   * * `e` - Access to the Soroban environment.
   */
  total_supply: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a set_fee_curve transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_fee_curve: ({fee}: {fee: FeeCurve}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a transfer_from transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Transfers `amount` of tokens from `from` to `to` using the
   * allowance mechanism. `amount` is then deducted from `spender`
   * allowance.
   * 
   * # Arguments
   * 
   * * `e` - Access to Soroban environment.
   * * `spender` - The address authorizing the transfer, and having its
   * allowance consumed during the transfer.
   * * `from` - The address holding the tokens which will be transferred.
   * * `to` - The address receiving the transferred tokens.
   * * `amount` - The amount of tokens to be transferred.
   * 
   * # Errors
   * 
   * * [`FungibleTokenError::InsufficientBalance`] - When attempting to
   * transfer more tokens than `from` current balance.
   * * [`FungibleTokenError::LessThanZero`] - When `amount < 0`.
   * * [`FungibleTokenError::InsufficientAllowance`] - When attempting to
   * transfer more tokens than `spender` current allowance.
   * 
   * # Events
   * 
   * * topics - `["transfer", from: Address, to: Address]`
   * * data - `[amount: i128]`
   */
  transfer_from: ({spender, from, to, amount}: {spender: string, from: string, to: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a acknowledge_nav transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Lets exits resume after a NAV move larger than the guard allows, once
   * a human has checked it. Applies to the print dated `timestamp` only.
   */
  acknowledge_nav: ({timestamp}: {timestamp: u64}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admin, usdc, fund, feed, desk, fee, guard}: {admin: string, usdc: string, fund: string, feed: string, desk: string, fee: FeeCurve, guard: Guard},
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
    return ContractClient.deploy({admin, usdc, fund, feed, desk, fee, guard}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAACgAAAAAAAAALTm90UG9zaXRpdmUAAAAAAQAAACdUaGUgTkFWIGZlZWQgaGFzIG5vIHByaW50IGZvciB0aGUgZnVuZC4AAAAABU5vTmF2AAAAAAAAAgAAADBUaGUgbGF0ZXN0IE5BViBpcyBvbGRlciB0aGFuIGBtYXhfbmF2X2FnZV9zZWNzYC4AAAAITmF2U3RhbGUAAAADAAAAUFRoZSBsYXRlc3QgTkFWIG1vdmVkIG1vcmUgdGhhbiBgbWF4X25hdl9tb3ZlX2Jwc2AgYW5kIGhhcyBub3QgYmVlbgphY2tub3dsZWRnZWQuAAAACE5hdk1vdmVkAAAABAAAAChUaGUgYWRtaW4gaGFzIHBhdXNlZCBleGl0cyBhbmQgZGVwb3NpdHMuAAAABlBhdXNlZAAAAAAABQAAAC1UaGUgYW1vdW50IG91dCBpcyBiZWxvdyB0aGUgY2FsbGVyJ3MgbWluaW11bS4AAAAAAAAIU2xpcHBhZ2UAAAAGAAAAKFRoZSBwb29sIGRvZXMgbm90IGhvbGQgZW5vdWdoIGZyZWUgVVNEQy4AAAAVSW5zdWZmaWNpZW50TGlxdWlkaXR5AAAAAAAABwAAAC5UaGUgZGVwb3NpdCBpcyB0b28gc21hbGwgdG8gbWludCBhIHBvb2wgc2hhcmUuAAAAAAAKWmVyb1NoYXJlcwAAAAAACAAAAAAAAAAJQmFkQ29uZmlnAAAAAAAACQAAAAAAAAAMTWF0aE92ZXJmbG93AAAACg==",
        "AAAAAQAAAClMaW1pdHMgb24gdGhlIE5BViB0aGUgcG9vbCB3aWxsIHRyYWRlIG9uLgAAAAAAAAAAAAAFR3VhcmQAAAAAAAACAAAAAAAAABBtYXhfbmF2X2FnZV9zZWNzAAAABgAAAAAAAAAQbWF4X25hdl9tb3ZlX2JwcwAAAAQ=",
        "AAAAAQAAAAAAAAAAAAAABVF1b3RlAAAAAAAACQAAAAAAAAADZmVlAAAAAAsAAAAAAAAAB2ZlZV9wcG0AAAAABAAAAAAAAAAFZ3Jvc3MAAAAAAAALAAAAOVdoZXRoZXIgdGhlIHBvb2wgaG9sZHMgZW5vdWdoIGZyZWUgVVNEQyB0byBwYXkgYG91dGAgbm93LgAAAAAAAAZsaXF1aWQAAAAAAAEAAAAAAAAAA25hdgAAAAALAAAAAAAAAANvdXQAAAAACwAAAAAAAAAGc2hhcmVzAAAAAAALAAAAAAAAABV1dGlsaXphdGlvbl9hZnRlcl9icHMAAAAAAAAEAAAAAAAAAAd2ZXJkaWN0AAAAB9AAAAAHVmVyZGljdAA=",
        "AAAAAQAAAAAAAAAAAAAABkNvbmZpZwAAAAAABQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAARkZXNrAAAAEwAAAAAAAAAEZmVlZAAAABMAAAAAAAAABGZ1bmQAAAATAAAAAAAAAAR1c2RjAAAAEw==",
        "AAAABQAAAAAAAAAAAAAABkV4aXRlZAAAAAAAAgAAAARjdXJiAAAABGV4aXQAAAAFAAAAAAAAAAZob2xkZXIAAAAAABMAAAABAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAAAAAAAAAAAAANuYXYAAAAACwAAAAAAAAAAAAAAB2ZlZV9wcG0AAAAABAAAAAAAAAAAAAAAA291dAAAAAALAAAAAAAAAAI=",
        "AAAAAwAAADNUaGUgcHJlLWZsaWdodCB2ZXJkaWN0LCBpbiB0aGUgb3JkZXIgaXQgaXMgY2hlY2tlZC4AAAAAAAAAAAdWZXJkaWN0AAAAAAUAAAAAAAAAAkdvAAAAAAAAAAAAAAAAAAZQYXVzZWQAAAAAAAEAAAAAAAAABU5vTmF2AAAAAAAAAgAAAAAAAAAFU3RhbGUAAAAAAAADAAAAAAAAAAVNb3ZlZAAAAAAAAAQ=",
        "AAAAAQAAADpUaGUgcG9vbCdzIGJhbGFuY2Ugc2hlZXQuIFZhbHVlcyBhcmUgaW4gVVNEQyAoNyBkZWNpbWFscykuAAAAAAAAAAAACVBvb2xTdGF0ZQAAAAAAAAoAAAArRmVlIGZvciBhIHZhbmlzaGluZ2x5IHNtYWxsIGV4aXQgcmlnaHQgbm93LgAAAAALZmVlX3BwbV9ub3cAAAAABAAAAAAAAAAJZnJlZV91c2RjAAAAAAAACwAAADJGdW5kIHNoYXJlcyBib3VnaHQgYW5kIG5vdCB5ZXQgaGFuZGVkIHRvIHRoZSBkZXNrLgAAAAAAC2hlbGRfc2hhcmVzAAAAAAsAAAAAAAAACmhlbGRfdmFsdWUAAAAAAAsAAAAuQ2FzaCB0aGUgZGVzayBvd2VzIG9uIG9wZW4gcmVkZW1wdGlvbiB0aWNrZXRzLgAAAAAACWluX2ZsaWdodAAAAAAAAAsAAAAAAAAADG9wZW5fdGlja2V0cwAAAAQAAAAAAAAABnBhdXNlZAAAAAAAAQAAABhQb29sIHNoYXJlcyBvdXRzdGFuZGluZy4AAAAGc3VwcGx5AAAAAAALAAAAAAAAAAx0b3RhbF9hc3NldHMAAAALAAAAAAAAAA91dGlsaXphdGlvbl9icHMAAAAABA==",
        "AAAAAQAAACZFdmVyeXRoaW5nIHRoZSBnbyAvIG5vLWdvIHBhbmVsIHNob3dzLgAAAAAAAAAAAAlQcmVmbGlnaHQAAAAAAAAIAAAAMFdoZXRoZXIgdGhlIGFkbWluIGFja25vd2xlZGdlZCB0aGUgbGF0ZXN0IHByaW50LgAAAAxhY2tub3dsZWRnZWQAAAABAAAAAAAAAAVndWFyZAAAAAAAB9AAAAAFR3VhcmQAAAAAAAAAAAAACG1vdmVfYnBzAAAABAAAACBMYXRlc3QgTkFWICgwIGlmIHRoZXJlIGlzIG5vbmUpLgAAAANuYXYAAAAACwAAAAAAAAAMbmF2X2FnZV9zZWNzAAAABgAAAAAAAAANbmF2X3RpbWVzdGFtcAAAAAAAAAYAAAApVGhlIHByaW50IGJlZm9yZSBpdCAoMCBpZiB0aGVyZSBpcyBub25lKS4AAAAAAAAMcHJldmlvdXNfbmF2AAAACwAAAAAAAAAHdmVyZGljdAAAAAfQAAAAB1ZlcmRpY3QA",
        "AAAABQAAAAAAAAAAAAAACUNvbGxlY3RlZAAAAAAAAAIAAAAEY3VyYgAAAAljb2xsZWN0ZWQAAAAAAAACAAAAAAAAAAZ0aWNrZXQAAAAAAAYAAAABAAAAAAAAAAZwYXlvdXQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAACURlcG9zaXRlZAAAAAAAAAIAAAAEY3VyYgAAAAdkZXBvc2l0AAAAAAMAAAAAAAAABmxlbmRlcgAAAAAAEwAAAAEAAAAAAAAABmFzc2V0cwAAAAAACwAAAAAAAAAAAAAABnNoYXJlcwAAAAAACwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACVBhdXNlZFNldAAAAAAAAAIAAAAEY3VyYgAAAAZwYXVzZWQAAAAAAAEAAAAAAAAABnBhdXNlZAAAAAAAAQAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACVN1Ym1pdHRlZAAAAAAAAAIAAAAEY3VyYgAAAAlzdWJtaXR0ZWQAAAAAAAAEAAAAAAAAAAZ0aWNrZXQAAAAAAAYAAAABAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAAAAAAAAAAAAAZwYXlvdXQAAAAAAAsAAAAAAAAAAAAAAApzZXR0bGVzX2F0AAAAAAAGAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAACVdpdGhkcmF3bgAAAAAAAAIAAAAEY3VyYgAAAAh3aXRoZHJhdwAAAAMAAAAAAAAABmxlbmRlcgAAAAAAEwAAAAEAAAAAAAAABmFzc2V0cwAAAAAACwAAAAAAAAAAAAAABnNoYXJlcwAAAAAACwAAAAAAAAAC",
        "AAAAAQAAAAAAAAAAAAAAC0NyYW5rUmVwb3J0AAAAAAQAAAAAAAAACWNvbGxlY3RlZAAAAAAAAAsAAAArVGlja2V0cyBzZXR0bGVkIGFuZCBjb2xsZWN0ZWQgaW4gdGhpcyBjYWxsLgAAAAAHc2V0dGxlZAAAAAAEAAAAAAAAABBzdWJtaXR0ZWRfc2hhcmVzAAAACwAAACdUaWNrZXQgb3BlbmVkIGluIHRoaXMgY2FsbCAoMCBpZiBub25lKS4AAAAAEHN1Ym1pdHRlZF90aWNrZXQAAAAG",
        "AAAABQAAAAAAAAAAAAAAD05hdkFja25vd2xlZGdlZAAAAAACAAAABGN1cmIAAAAJbmF2X2Fja2VkAAAAAAAAAgAAAAAAAAADbmF2AAAAAAsAAAAAAAAAAAAAAAl0aW1lc3RhbXAAAAAAAAAGAAAAAAAAAAI=",
        "AAAAAAAAAmNEZXN0cm95cyBgYW1vdW50YCBvZiB0b2tlbnMgZnJvbSBgZnJvbWAuIEZvciBzdXBwbHktYXdhcmUgY29udHJhY3QKdHlwZXMgKGUuZy4gW2BjcmF0ZTo6ZnVuZ2libGU6OnRvdGFsX3N1cHBseTo6VG90YWxTdXBwbHlgXSksIHRoZSB0b3RhbApzdXBwbHkgaXMgdXBkYXRlZCBhY2NvcmRpbmdseS4KCiMgQXJndW1lbnRzCgoqIGBlYCAtIEFjY2VzcyB0byB0aGUgU29yb2JhbiBlbnZpcm9ubWVudC4KKiBgZnJvbWAgLSBUaGUgYWNjb3VudCB3aG9zZSB0b2tlbnMgYXJlIGRlc3Ryb3llZC4KKiBgYW1vdW50YCAtIFRoZSBhbW91bnQgb2YgdG9rZW5zIHRvIGJ1cm4uCgojIEVycm9ycwoKKiBbYGNyYXRlOjpmdW5naWJsZTo6RnVuZ2libGVUb2tlbkVycm9yOjpJbnN1ZmZpY2llbnRCYWxhbmNlYF0gLSBXaGVuCmF0dGVtcHRpbmcgdG8gYnVybiBtb3JlIHRva2VucyB0aGFuIGBmcm9tYCBjdXJyZW50IGJhbGFuY2UuCiogW2BjcmF0ZTo6ZnVuZ2libGU6OkZ1bmdpYmxlVG9rZW5FcnJvcjo6TGVzc1RoYW5aZXJvYF0gLSBXaGVuIGBhbW91bnQgPAowYC4KCiMgRXZlbnRzCgoqIHRvcGljcyAtIGBbImJ1cm4iLCBmcm9tOiBBZGRyZXNzXWAKKiBkYXRhIC0gYFthbW91bnQ6IGkxMjhdYAAAAAAEYnVybgAAAAIAAAAAAAAABGZyb20AAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAA",
        "AAAAAAAAAMlTZWxscyBgc2hhcmVzYCBvZiB0aGUgZnVuZCB0byB0aGUgcG9vbCBhdCBOQVYgbWludXMgdGhlIGV4aXQgZmVlIGFuZApwYXlzIHRoZSBVU0RDIHRvIGBob2xkZXJgIGF0IG9uY2UuIEZhaWxzIGlmIHRoZSBwcmUtZmxpZ2h0IGlzIG5vdApgR29gLCBpZiB0aGUgcG9vbCBjYW5ub3QgcGF5LCBvciBpZiB0aGUgcGF5b3V0IGlzIGJlbG93IGBtaW5fb3V0YC4AAAAAAAAEZXhpdAAAAAMAAAAAAAAABmhvbGRlcgAAAAAAEwAAAAAAAAAGc2hhcmVzAAAAAAALAAAAAAAAAAdtaW5fb3V0AAAAAAsAAAABAAAACw==",
        "AAAAAAAAAFVSZXR1cm5zIHRoZSBuYW1lIGZvciB0aGlzIHRva2VuLgoKIyBBcmd1bWVudHMKCiogYGVgIC0gQWNjZXNzIHRvIFNvcm9iYW4gZW52aXJvbm1lbnQuAAAAAAAABG5hbWUAAAAAAAAAAQAAABA=",
        "AAAAAAAAAJJBbnlvbmUgbWF5IGNhbGwgdGhpcy4gQ29sbGVjdHMgZXZlcnkgcmVkZW1wdGlvbiB0aGF0IGhhcyBzZXR0bGVkLAp0aGVuLCBpZiB0aGUgZGVzaydzIHdpbmRvdyBpcyBvcGVuLCBoYW5kcyBpdCBhbGwgdGhlIGZ1bmQgc2hhcmVzIHRoZQpwb29sIGhvbGRzLgAAAAAABWNyYW5rAAAAAAAAAAAAAAEAAAfQAAAAC0NyYW5rUmVwb3J0AA==",
        "AAAAAAAAAAAAAAAFZ3VhcmQAAAAAAAAAAAAAAQAAB9AAAAAFR3VhcmQAAAA=",
        "AAAAAAAAAC1QcmljZXMgYW4gZXhpdCBvZiBgc2hhcmVzYCB3aXRob3V0IG1ha2luZyBpdC4AAAAAAAAFcXVvdGUAAAAAAAABAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAABAAAH0AAAAAVRdW90ZQAAAA==",
        "AAAAAAAAAAAAAAAFc3RhdGUAAAAAAAAAAAAAAQAAB9AAAAAJUG9vbFN0YXRlAAAA",
        "AAAAAAAAAAAAAAAGY29uZmlnAAAAAAAAAAAAAQAAB9AAAAAGQ29uZmlnAAA=",
        "AAAAAAAAAFdSZXR1cm5zIHRoZSBzeW1ib2wgZm9yIHRoaXMgdG9rZW4uCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gU29yb2JhbiBlbnZpcm9ubWVudC4AAAAABnN5bWJvbAAAAAAAAAAAAAEAAAAQ",
        "AAAAAAAAAydTZXRzIHRoZSBhbW91bnQgb2YgdG9rZW5zIGEgYHNwZW5kZXJgIGlzIGFsbG93ZWQgdG8gc3BlbmQgb24gYmVoYWxmIG9mCmFuIGBvd25lcmAuIE92ZXJyaWRlcyBhbnkgZXhpc3RpbmcgYWxsb3dhbmNlIHNldCBiZXR3ZWVuIGBzcGVuZGVyYCBhbmQKYG93bmVyYC4KCiMgQXJndW1lbnRzCgoqIGBlYCAtIEFjY2VzcyB0byBTb3JvYmFuIGVudmlyb25tZW50LgoqIGBvd25lcmAgLSBUaGUgYWRkcmVzcyBob2xkaW5nIHRoZSB0b2tlbnMuCiogYHNwZW5kZXJgIC0gVGhlIGFkZHJlc3MgYXV0aG9yaXplZCB0byBzcGVuZCB0aGUgdG9rZW5zLgoqIGBhbW91bnRgIC0gVGhlIGFtb3VudCBvZiB0b2tlbnMgbWFkZSBhdmFpbGFibGUgdG8gYHNwZW5kZXJgLgoqIGBsaXZlX3VudGlsX2xlZGdlcmAgLSBUaGUgbGVkZ2VyIG51bWJlciBhdCB3aGljaCB0aGUgYWxsb3dhbmNlCmV4cGlyZXMuCgojIEVycm9ycwoKKiBbYEZ1bmdpYmxlVG9rZW5FcnJvcjo6SW52YWxpZExpdmVVbnRpbExlZGdlcmBdIC0gT2NjdXJzIHdoZW4KYXR0ZW1wdGluZyB0byBzZXQgYGxpdmVfdW50aWxfbGVkZ2VyYCB0aGF0IGlzIGxlc3MgdGhhbiB0aGUgY3VycmVudApsZWRnZXIgbnVtYmVyIGFuZCBncmVhdGVyIHRoYW4gYDBgLgoqIFtgRnVuZ2libGVUb2tlbkVycm9yOjpMZXNzVGhhblplcm9gXSAtIE9jY3VycyB3aGVuIGBhbW91bnQgPCAwYC4KCiMgRXZlbnRzCgoqIHRvcGljcyAtIGBbImFwcHJvdmUiLCBvd25lcjogQWRkcmVzcywgc3BlbmRlcjogQWRkcmVzc11gCiogZGF0YSAtIGBbYW1vdW50OiBpMTI4LCBsaXZlX3VudGlsX2xlZGdlcjogdTMyXWAAAAAAB2FwcHJvdmUAAAAABAAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAdzcGVuZGVyAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAARbGl2ZV91bnRpbF9sZWRnZXIAAAAAAAAEAAAAAA==",
        "AAAAAAAAAKpSZXR1cm5zIHRoZSBhbW91bnQgb2YgdG9rZW5zIGhlbGQgYnkgYGFjY291bnRgLgoKIyBBcmd1bWVudHMKCiogYGVgIC0gQWNjZXNzIHRvIHRoZSBTb3JvYmFuIGVudmlyb25tZW50LgoqIGBhY2NvdW50YCAtIFRoZSBhZGRyZXNzIGZvciB3aGljaCB0aGUgYmFsYW5jZSBpcyBiZWluZyBxdWVyaWVkLgAAAAAAB2JhbGFuY2UAAAAAAQAAAAAAAAAHYWNjb3VudAAAAAATAAAAAQAAAAs=",
        "AAAAAAAAADlEZXBvc2l0cyBgYXNzZXRzYCBVU0RDIGFuZCBtaW50cyBwb29sIHNoYXJlcyB0byBgbGVuZGVyYC4AAAAAAAAHZGVwb3NpdAAAAAADAAAAAAAAAAZsZW5kZXIAAAAAABMAAAAAAAAABmFzc2V0cwAAAAAACwAAAAAAAAAKbWluX3NoYXJlcwAAAAAACwAAAAEAAAAL",
        "AAAAAAAAAD1UaGUgcG9vbCdzIG9wZW4gcmVkZW1wdGlvbiB0aWNrZXRzLCBhcyB0aGUgZGVzayByZWNvcmRzIHRoZW0uAAAAAAAAB3RpY2tldHMAAAAAAAAAAAEAAAPqAAAH0AAAAAZUaWNrZXQAAA==",
        "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAA=",
        "AAAAAAAAAHxSZXR1cm5zIHRoZSBudW1iZXIgb2YgZGVjaW1hbHMgdXNlZCB0byByZXByZXNlbnQgYW1vdW50cyBvZiB0aGlzIHRva2VuLgoKIyBBcmd1bWVudHMKCiogYGVgIC0gQWNjZXNzIHRvIFNvcm9iYW4gZW52aXJvbm1lbnQuAAAACGRlY2ltYWxzAAAAAAAAAAEAAAAE",
        "AAAAAAAAAn1UcmFuc2ZlcnMgYGFtb3VudGAgb2YgdG9rZW5zIGZyb20gYGZyb21gIHRvIGB0b2AuCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gU29yb2JhbiBlbnZpcm9ubWVudC4KKiBgZnJvbWAgLSBUaGUgYWRkcmVzcyBob2xkaW5nIHRoZSB0b2tlbnMuCiogYHRvYCAtIFRoZSBhZGRyZXNzIHJlY2VpdmluZyB0aGUgdHJhbnNmZXJyZWQgdG9rZW5zLgoqIGBhbW91bnRgIC0gVGhlIGFtb3VudCBvZiB0b2tlbnMgdG8gYmUgdHJhbnNmZXJyZWQuCgojIEVycm9ycwoKKiBbYEZ1bmdpYmxlVG9rZW5FcnJvcjo6SW5zdWZmaWNpZW50QmFsYW5jZWBdIC0gV2hlbiBhdHRlbXB0aW5nIHRvCnRyYW5zZmVyIG1vcmUgdG9rZW5zIHRoYW4gYGZyb21gIGN1cnJlbnQgYmFsYW5jZS4KKiBbYEZ1bmdpYmxlVG9rZW5FcnJvcjo6TGVzc1RoYW5aZXJvYF0gLSBXaGVuIGBhbW91bnQgPCAwYC4KCiMgRXZlbnRzCgoqIHRvcGljcyAtIGBbInRyYW5zZmVyIiwgZnJvbTogQWRkcmVzcywgdG86IEFkZHJlc3NdYAoqIGRhdGEgLSBgYW1vdW50OiBpMTI4YCAod2hlbiBgdG9gIGhhcyBubyBtdXhlZCBJRCkKKiBkYXRhIC0gYHt0b19tdXhlZF9pZDogT3B0aW9uPHU2ND4sIGFtb3VudDogaTEyOH1gICh3aGVuIGB0b2AgaGFzIGEKbXV4ZWQgSUQpAAAAAAAACHRyYW5zZmVyAAAAAwAAAAAAAAAEZnJvbQAAABMAAAAAAAAAAnRvAAAAAAAUAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAA",
        "AAAAAAAAAMRCdXJucyBgc2hhcmVzYCBwb29sIHNoYXJlcyBhbmQgcGF5cyB0aGVpciB2YWx1ZSBpbiBVU0RDLiBPbmx5IGZyZWUKVVNEQyBjYW4gbGVhdmU6IGNhc2ggdGllZCB1cCBpbiBmdW5kIHNoYXJlcyBjb21lcyBiYWNrIGFzIHRoZSBkZXNrCnNldHRsZXMuIEFsbG93ZWQgd2hpbGUgcGF1c2VkLCBzbyBsZW5kZXJzIGFyZSBuZXZlciBsb2NrZWQgaW4uAAAACHdpdGhkcmF3AAAAAwAAAAAAAAAGbGVuZGVyAAAAAAATAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAAAAAAACm1pbl9hc3NldHMAAAAAAAsAAAABAAAACw==",
        "AAAAAAAAAPBSZXR1cm5zIHRoZSBhbW91bnQgb2YgdG9rZW5zIGEgYHNwZW5kZXJgIGlzIGFsbG93ZWQgdG8gc3BlbmQgb24gYmVoYWxmCm9mIGFuIGBvd25lcmAuCgojIEFyZ3VtZW50cwoKKiBgZWAgLSBBY2Nlc3MgdG8gU29yb2JhbiBlbnZpcm9ubWVudC4KKiBgb3duZXJgIC0gVGhlIGFkZHJlc3MgaG9sZGluZyB0aGUgdG9rZW5zLgoqIGBzcGVuZGVyYCAtIFRoZSBhZGRyZXNzIGF1dGhvcml6ZWQgdG8gc3BlbmQgdGhlIHRva2Vucy4AAAAJYWxsb3dhbmNlAAAAAAAAAgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAdzcGVuZGVyAAAAABMAAAABAAAACw==",
        "AAAAAAAAAxpEZXN0cm95cyBgYW1vdW50YCBvZiB0b2tlbnMgZnJvbSBgZnJvbWAuIEZvciBzdXBwbHktYXdhcmUgY29udHJhY3QKdHlwZXMgKGUuZy4gW2BjcmF0ZTo6ZnVuZ2libGU6OnRvdGFsX3N1cHBseTo6VG90YWxTdXBwbHlgXSksIHRoZSB0b3RhbApzdXBwbHkgaXMgdXBkYXRlZCBhY2NvcmRpbmdseS4KCiMgQXJndW1lbnRzCgoqIGBlYCAtIEFjY2VzcyB0byB0aGUgU29yb2JhbiBlbnZpcm9ubWVudC4KKiBgc3BlbmRlcmAgLSBUaGUgYWRkcmVzcyBhdXRob3JpemVkIHRvIGJ1cm4gdGhlIHRva2Vucy4KKiBgZnJvbWAgLSBUaGUgYWNjb3VudCB3aG9zZSB0b2tlbnMgYXJlIGRlc3Ryb3llZC4KKiBgYW1vdW50YCAtIFRoZSBhbW91bnQgb2YgdG9rZW5zIHRvIGJ1cm4uCgojIEVycm9ycwoKKiBbYGNyYXRlOjpmdW5naWJsZTo6RnVuZ2libGVUb2tlbkVycm9yOjpJbnN1ZmZpY2llbnRCYWxhbmNlYF0gLSBXaGVuCmF0dGVtcHRpbmcgdG8gYnVybiBtb3JlIHRva2VucyB0aGFuIGBmcm9tYCBjdXJyZW50IGJhbGFuY2UuCiogW2BjcmF0ZTo6ZnVuZ2libGU6OkZ1bmdpYmxlVG9rZW5FcnJvcjo6SW5zdWZmaWNpZW50QWxsb3dhbmNlYF0gLSBXaGVuCmF0dGVtcHRpbmcgdG8gYnVybiBtb3JlIHRva2VucyB0aGFuIGBmcm9tYCBhbGxvd2FuY2UuCiogW2BjcmF0ZTo6ZnVuZ2libGU6OkZ1bmdpYmxlVG9rZW5FcnJvcjo6TGVzc1RoYW5aZXJvYF0gLSBXaGVuIGBhbW91bnQgPAowYC4KCiMgRXZlbnRzCgoqIHRvcGljcyAtIGBbImJ1cm4iLCBmcm9tOiBBZGRyZXNzXWAKKiBkYXRhIC0gYFthbW91bnQ6IGkxMjhdYAAAAAAACWJ1cm5fZnJvbQAAAAAAAAMAAAAAAAAAB3NwZW5kZXIAAAAAEwAAAAAAAAAEZnJvbQAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAA=",
        "AAAAAAAAAAAAAAAJZmVlX2N1cnZlAAAAAAAAAAAAAAEAAAfQAAAACEZlZUN1cnZl",
        "AAAAAAAAAAAAAAAJcHJlZmxpZ2h0AAAAAAAAAAAAAAEAAAfQAAAACVByZWZsaWdodAAAAA==",
        "AAAAAAAAAAAAAAAJc2V0X2FkbWluAAAAAAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAA==",
        "AAAAAAAAAAAAAAAJc2V0X2d1YXJkAAAAAAAAAQAAAAAAAAAFZ3VhcmQAAAAAAAfQAAAABUd1YXJkAAAAAAAAAA==",
        "AAAAAAAAAAAAAAAKc2V0X3BhdXNlZAAAAAAAAQAAAAAAAAAGcGF1c2VkAAAAAAABAAAAAA==",
        "AAAAAAAAAGtSZXR1cm5zIHRoZSB0b3RhbCBhbW91bnQgb2YgdG9rZW5zIGluIGNpcmN1bGF0aW9uLgoKIyBBcmd1bWVudHMKCiogYGVgIC0gQWNjZXNzIHRvIHRoZSBTb3JvYmFuIGVudmlyb25tZW50LgAAAAAMdG90YWxfc3VwcGx5AAAAAAAAAAEAAAAL",
        "AAAAAAAAAM8qIGB1c2RjYCAtIHRoZSBjYXNoIHRva2VuIGxlbmRlcnMgZGVwb3NpdCBhbmQgZXhpdHMgYXJlIHBhaWQgaW4uCiogYGZ1bmRgIC0gdGhlIGZ1bmQgc2hhcmUgdG9rZW4gdGhlIHBvb2wgYnV5cy4KKiBgZmVlZGAgLSB0aGUgZnVuZCdzIFNFUC00MCBOQVYgZmVlZCwgcXVvdGVkIGluIGB1c2RjYC4KKiBgZGVza2AgLSB0aGUgZnVuZCdzIHJlZGVtcHRpb24gZGVzay4AAAAADV9fY29uc3RydWN0b3IAAAAAAAAHAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAABHVzZGMAAAATAAAAAAAAAARmdW5kAAAAEwAAAAAAAAAEZmVlZAAAABMAAAAAAAAABGRlc2sAAAATAAAAAAAAAANmZWUAAAAH0AAAAAhGZWVDdXJ2ZQAAAAAAAAAFZ3VhcmQAAAAAAAfQAAAABUd1YXJkAAAAAAAAAA==",
        "AAAAAAAAAAAAAAANc2V0X2ZlZV9jdXJ2ZQAAAAAAAAEAAAAAAAAAA2ZlZQAAAAfQAAAACEZlZUN1cnZlAAAAAA==",
        "AAAAAAAAA2dUcmFuc2ZlcnMgYGFtb3VudGAgb2YgdG9rZW5zIGZyb20gYGZyb21gIHRvIGB0b2AgdXNpbmcgdGhlCmFsbG93YW5jZSBtZWNoYW5pc20uIGBhbW91bnRgIGlzIHRoZW4gZGVkdWN0ZWQgZnJvbSBgc3BlbmRlcmAKYWxsb3dhbmNlLgoKIyBBcmd1bWVudHMKCiogYGVgIC0gQWNjZXNzIHRvIFNvcm9iYW4gZW52aXJvbm1lbnQuCiogYHNwZW5kZXJgIC0gVGhlIGFkZHJlc3MgYXV0aG9yaXppbmcgdGhlIHRyYW5zZmVyLCBhbmQgaGF2aW5nIGl0cwphbGxvd2FuY2UgY29uc3VtZWQgZHVyaW5nIHRoZSB0cmFuc2Zlci4KKiBgZnJvbWAgLSBUaGUgYWRkcmVzcyBob2xkaW5nIHRoZSB0b2tlbnMgd2hpY2ggd2lsbCBiZSB0cmFuc2ZlcnJlZC4KKiBgdG9gIC0gVGhlIGFkZHJlc3MgcmVjZWl2aW5nIHRoZSB0cmFuc2ZlcnJlZCB0b2tlbnMuCiogYGFtb3VudGAgLSBUaGUgYW1vdW50IG9mIHRva2VucyB0byBiZSB0cmFuc2ZlcnJlZC4KCiMgRXJyb3JzCgoqIFtgRnVuZ2libGVUb2tlbkVycm9yOjpJbnN1ZmZpY2llbnRCYWxhbmNlYF0gLSBXaGVuIGF0dGVtcHRpbmcgdG8KdHJhbnNmZXIgbW9yZSB0b2tlbnMgdGhhbiBgZnJvbWAgY3VycmVudCBiYWxhbmNlLgoqIFtgRnVuZ2libGVUb2tlbkVycm9yOjpMZXNzVGhhblplcm9gXSAtIFdoZW4gYGFtb3VudCA8IDBgLgoqIFtgRnVuZ2libGVUb2tlbkVycm9yOjpJbnN1ZmZpY2llbnRBbGxvd2FuY2VgXSAtIFdoZW4gYXR0ZW1wdGluZyB0bwp0cmFuc2ZlciBtb3JlIHRva2VucyB0aGFuIGBzcGVuZGVyYCBjdXJyZW50IGFsbG93YW5jZS4KCiMgRXZlbnRzCgoqIHRvcGljcyAtIGBbInRyYW5zZmVyIiwgZnJvbTogQWRkcmVzcywgdG86IEFkZHJlc3NdYAoqIGRhdGEgLSBgW2Ftb3VudDogaTEyOF1gAAAAAA10cmFuc2Zlcl9mcm9tAAAAAAAABAAAAAAAAAAHc3BlbmRlcgAAAAATAAAAAAAAAARmcm9tAAAAEwAAAAAAAAACdG8AAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAA=",
        "AAAAAAAAAIpMZXRzIGV4aXRzIHJlc3VtZSBhZnRlciBhIE5BViBtb3ZlIGxhcmdlciB0aGFuIHRoZSBndWFyZCBhbGxvd3MsIG9uY2UKYSBodW1hbiBoYXMgY2hlY2tlZCBpdC4gQXBwbGllcyB0byB0aGUgcHJpbnQgZGF0ZWQgYHRpbWVzdGFtcGAgb25seS4AAAAAAA9hY2tub3dsZWRnZV9uYXYAAAAAAQAAAAAAAAAJdGltZXN0YW1wAAAAAAAABgAAAAA=",
        "AAAAAQAAASZFeGl0IGZlZSBhcyBhIGZ1bmN0aW9uIG9mIHV0aWxpemF0aW9uIGB1YCAoMCB0byAxKToKYGZlZV9icHMgPSBiYXNlX2JwcyArIHNsb3BlX2JwcyAqIHVeMmAuCgpUaGUgcXVhZHJhdGljIGtlZXBzIGV4aXRzIGNoZWFwIHdoaWxlIHRoZSBwb29sIGlzIGxpcXVpZCBhbmQgbWFrZXMgdGhlCmxhc3QgZG9sbGFycyBvZiBsaXF1aWRpdHkgZXhwZW5zaXZlLCB3aGljaCBpcyB3aGVuIGxlbmRlcnMgYXJlIHRha2luZyB0aGUKbW9zdCByaXNrIGFuZCB3aGVuIG5ldyBsZW5kZXJzIHNob3VsZCBiZSBwYWlkIHRvIGFycml2ZS4AAAAAAAAAAAAIRmVlQ3VydmUAAAACAAAAAAAAAAhiYXNlX2JwcwAAAAQAAAAAAAAACXNsb3BlX2JwcwAAAAAAAAQ=",
        "AAAAAQAAACtBIHJlZGVtcHRpb24gcmVxdWVzdCBoZWxkIGJ5IGEgZnVuZCdzIGRlc2suAAAAAAAAAAAGVGlja2V0AAAAAAAIAAAAAAAAAAdjbGFpbWVkAAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAANk5BViB0aGUgcmVxdWVzdCB3YXMgc3RydWNrIGF0LCBpbiB0aGUgZmVlZCdzIGRlY2ltYWxzLgAAAAAAA25hdgAAAAALAAAAAAAAAAVvd25lcgAAAAAAABMAAAAlQ2FzaCBvd2VkIGF0IHNldHRsZW1lbnQgKDcgZGVjaW1hbHMpLgAAAAAAAAZwYXlvdXQAAAAAAAsAAAAAAAAADHJlcXVlc3RlZF9hdAAAAAYAAAAAAAAACnNldHRsZXNfYXQAAAAAAAYAAAAjRnVuZCBzaGFyZXMgaGFuZGVkIGluICg3IGRlY2ltYWxzKS4AAAAABnNoYXJlcwAAAAAACw==",
        "AAAABQAAACVFdmVudCBlbWl0dGVkIHdoZW4gdG9rZW5zIGFyZSBidXJuZWQuAAAAAAAAAAAAAARCdXJuAAAAAQAAAARidXJuAAAAAgAAAAAAAAAEZnJvbQAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAACVFdmVudCBlbWl0dGVkIHdoZW4gdG9rZW5zIGFyZSBtaW50ZWQuAAAAAAAAAAAAAARNaW50AAAAAQAAAARtaW50AAAAAgAAAAAAAAACdG8AAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAACxFdmVudCBlbWl0dGVkIHdoZW4gYW4gYWxsb3dhbmNlIGlzIGFwcHJvdmVkLgAAAAAAAAAHQXBwcm92ZQAAAAABAAAAB2FwcHJvdmUAAAAABAAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAAAAAAAAHc3BlbmRlcgAAAAATAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAARbGl2ZV91bnRpbF9sZWRnZXIAAAAAAAAEAAAAAAAAAAI=",
        "AAAABQAAASFFdmVudCBlbWl0dGVkIHdoZW4gdG9rZW5zIGFyZSB0cmFuc2ZlcnJlZCBiZXR3ZWVuIGFkZHJlc3NlcyB3aXRob3V0IGEKbXV4ZWQgZGVzdGluYXRpb24uCgpQZXIgU0VQLTQxLCB0aGUgZXZlbnQgZGF0YSBpcyBhIGJhcmUgYGkxMjhgIHdoZW4gbm8gbXV4ZWQgYWRkcmVzcyBpcwppbnZvbHZlZC4gVGhlIGBkYXRhX2Zvcm1hdCA9ICJzaW5nbGUtdmFsdWUiYCBhdHRyaWJ1dGUgZW5zdXJlcyB0aGUKYGFtb3VudGAgZmllbGQgaXMgc2VyaWFsaXplZCBhcyBhIGJhcmUgdmFsdWUgcmF0aGVyIHRoYW4gYSBtYXAuAAAAAAAAAAAAAAhUcmFuc2ZlcgAAAAEAAAAIdHJhbnNmZXIAAAADAAAAAAAAAARmcm9tAAAAEwAAAAEAAAAAAAAAAnRvAAAAAAATAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAA=",
        "AAAABQAAAZdFdmVudCBlbWl0dGVkIHdoZW4gdG9rZW5zIGFyZSB0cmFuc2ZlcnJlZCB0byBhIG11eGVkIGFkZHJlc3MuCgpQZXIgU0VQLTQxLCB3aGVuIHRoZSBkZXN0aW5hdGlvbiBpcyBhIFtgTXV4ZWRBZGRyZXNzYF0gdGhlIGV2ZW50IGRhdGEKY2FycmllcyBib3RoIHRoZSBhbW91bnQgYW5kIHRoZSBtdXhlZCBpZGVudGlmaWVyIHNvIHRoYXQgb2ZmLWNoYWluCmNvbnN1bWVycyBjYW4gYXR0cmlidXRlIHRoZSB0cmFuc2ZlciB0byB0aGUgY29ycmVjdCBzdWItYWNjb3VudC4KClVzZXMgYHRvcGljcyA9IFsidHJhbnNmZXIiXWAgc28gdGhhdCBib3RoIFtgVHJhbnNmZXJgXSBhbmQKW2BNdXhlZFRyYW5zZmVyYF0gc2hhcmUgdGhlIHNhbWUgYCJ0cmFuc2ZlciJgIGV2ZW50IHN5bWJvbCwgYXMgcmVxdWlyZWQKYnkgU0VQLTQxLgAAAAAAAAAADU11eGVkVHJhbnNmZXIAAAAAAAABAAAACHRyYW5zZmVyAAAABAAAAAAAAAAEZnJvbQAAABMAAAABAAAAAAAAAAJ0bwAAAAAAEwAAAAEAAAAAAAAAC3RvX211eGVkX2lkAAAAA+gAAAAGAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=",
        "AAAABAAAAAAAAAAAAAAAEkZ1bmdpYmxlVG9rZW5FcnJvcgAAAAAADwAAAG5JbmRpY2F0ZXMgYW4gZXJyb3IgcmVsYXRlZCB0byB0aGUgY3VycmVudCBiYWxhbmNlIG9mIGFjY291bnQgZnJvbSB3aGljaAp0b2tlbnMgYXJlIGV4cGVjdGVkIHRvIGJlIHRyYW5zZmVycmVkLgAAAAAAE0luc3VmZmljaWVudEJhbGFuY2UAAAAAZAAAAGRJbmRpY2F0ZXMgYSBmYWlsdXJlIHdpdGggdGhlIGFsbG93YW5jZSBtZWNoYW5pc20gd2hlbiBhIGdpdmVuIHNwZW5kZXIKZG9lc24ndCBoYXZlIGVub3VnaCBhbGxvd2FuY2UuAAAAFUluc3VmZmljaWVudEFsbG93YW5jZQAAAAAAAGUAAABNSW5kaWNhdGVzIGFuIGludmFsaWQgdmFsdWUgZm9yIGBsaXZlX3VudGlsX2xlZGdlcmAgd2hlbiBzZXR0aW5nIGFuCmFsbG93YW5jZS4AAAAAAAAWSW52YWxpZExpdmVVbnRpbExlZGdlcgAAAAAAZgAAADJJbmRpY2F0ZXMgYW4gZXJyb3Igd2hlbiBhbiBpbnB1dCB0aGF0IG11c3QgYmUgPj0gMAAAAAAADExlc3NUaGFuWmVybwAAAGcAAAA9SW5kaWNhdGVzIGFuIG92ZXJmbG93IG9yIHVuZGVyZmxvdyBpbiBhbiBhcml0aG1ldGljIG9wZXJhdGlvbgAAAAAAAAxNYXRoT3ZlcmZsb3cAAABoAAAAKkluZGljYXRlcyBhY2Nlc3MgdG8gdW5pbml0aWFsaXplZCBtZXRhZGF0YQAAAAAADVVuc2V0TWV0YWRhdGEAAAAAAABpAAAAUkluZGljYXRlcyB0aGF0IHRoZSBvcGVyYXRpb24gd291bGQgaGF2ZSBjYXVzZWQgYHRvdGFsX3N1cHBseWAgdG8gZXhjZWVkCnRoZSBgY2FwYC4AAAAAAAtFeGNlZWRlZENhcAAAAABqAAAANkluZGljYXRlcyB0aGUgc3VwcGxpZWQgYGNhcGAgaXMgbm90IGEgdmFsaWQgY2FwIHZhbHVlLgAAAAAACkludmFsaWRDYXAAAAAAAGsAAAAeSW5kaWNhdGVzIHRoZSBDYXAgd2FzIG5vdCBzZXQuAAAAAAAJQ2FwTm90U2V0AAAAAAAAbAAAACZJbmRpY2F0ZXMgdGhlIFNBQyBhZGRyZXNzIHdhcyBub3Qgc2V0LgAAAAAACVNBQ05vdFNldAAAAAAAAG0AAAAwSW5kaWNhdGVzIGEgU0FDIGFkZHJlc3MgZGlmZmVyZW50IHRoYW4gZXhwZWN0ZWQuAAAAElNBQ0FkZHJlc3NNaXNtYXRjaAAAAAAAbgAAAENJbmRpY2F0ZXMgYSBtaXNzaW5nIGZ1bmN0aW9uIHBhcmFtZXRlciBpbiB0aGUgU0FDIGNvbnRyYWN0IGNvbnRleHQuAAAAABFTQUNNaXNzaW5nRm5QYXJhbQAAAAAAAG8AAABESW5kaWNhdGVzIGFuIGludmFsaWQgZnVuY3Rpb24gcGFyYW1ldGVyIGluIHRoZSBTQUMgY29udHJhY3QgY29udGV4dC4AAAARU0FDSW52YWxpZEZuUGFyYW0AAAAAAABwAAAAMVRoZSB1c2VyIGlzIG5vdCBhbGxvd2VkIHRvIHBlcmZvcm0gdGhpcyBvcGVyYXRpb24AAAAAAAAOVXNlck5vdEFsbG93ZWQAAAAAAHEAAAA1VGhlIHVzZXIgaXMgYmxvY2tlZCBhbmQgY2Fubm90IHBlcmZvcm0gdGhpcyBvcGVyYXRpb24AAAAAAAALVXNlckJsb2NrZWQAAAAAcg==" ]),
      options
    )
  }
  public readonly fromJSON = {
    burn: this.txFromJSON<null>,
        exit: this.txFromJSON<i128>,
        name: this.txFromJSON<string>,
        crank: this.txFromJSON<CrankReport>,
        guard: this.txFromJSON<Guard>,
        quote: this.txFromJSON<Quote>,
        state: this.txFromJSON<PoolState>,
        config: this.txFromJSON<Config>,
        symbol: this.txFromJSON<string>,
        approve: this.txFromJSON<null>,
        balance: this.txFromJSON<i128>,
        deposit: this.txFromJSON<i128>,
        tickets: this.txFromJSON<Array<Ticket>>,
        upgrade: this.txFromJSON<null>,
        decimals: this.txFromJSON<u32>,
        transfer: this.txFromJSON<null>,
        withdraw: this.txFromJSON<i128>,
        allowance: this.txFromJSON<i128>,
        burn_from: this.txFromJSON<null>,
        fee_curve: this.txFromJSON<FeeCurve>,
        preflight: this.txFromJSON<Preflight>,
        set_admin: this.txFromJSON<null>,
        set_guard: this.txFromJSON<null>,
        set_paused: this.txFromJSON<null>,
        total_supply: this.txFromJSON<i128>,
        set_fee_curve: this.txFromJSON<null>,
        transfer_from: this.txFromJSON<null>,
        acknowledge_nav: this.txFromJSON<null>
  }
}