import { Keypair, Networks as Passphrases, TransactionBuilder } from "@stellar/stellar-sdk";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { network } from "../config";
import type { Signer } from "./stellar";

const STORAGE_KEY = "curb.wallet";
/** A testnet-only key kept in this browser, for trying Curb without a wallet extension. */
const BURNER_KEY = "curb.burner";
const BURNER_ID = "browser-test-wallet";
export const burnerAllowed = network.passphrase === Passphrases.TESTNET;

function burnerKeypair(create: boolean): Keypair | null {
  if (!burnerAllowed) return null;
  try {
    const saved = localStorage.getItem(BURNER_KEY);
    if (saved) return Keypair.fromSecret(saved);
    if (!create) return null;
    const kp = Keypair.random();
    localStorage.setItem(BURNER_KEY, kp.secret());
    return kp;
  } catch {
    return null;
  }
}

function burnerSigner(kp: Keypair): Signer {
  return {
    address: kp.publicKey(),
    signTransaction: async (xdr, opts) => {
      const tx = TransactionBuilder.fromXDR(xdr, opts?.networkPassphrase ?? network.passphrase);
      tx.sign(kp);
      return { signedTxXdr: tx.toXDR(), signerAddress: kp.publicKey() };
    },
  };
}

/** The wallet kit (and its many wallet modules) loads only when someone connects one. */
let kitPromise: Promise<typeof import("./kit").StellarWalletsKit> | null = null;
const kit = () => (kitPromise ??= import("./kit").then((m) => m.startKit()));

export type WalletKind = "extension" | "burner";

interface WalletState {
  address: string | null;
  kind: WalletKind | null;
  signer: Signer | null;
  connect: () => Promise<string | null>;
  disconnect: () => Promise<void>;
}

const WalletContext = createContext<WalletState | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [burner, setBurner] = useState<Keypair | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pick = useRef<((a: string | null) => void) | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return;
    try {
      const { walletId, address: a } = JSON.parse(saved) as { walletId: string; address: string };
      if (walletId === BURNER_ID) {
        const kp = burnerKeypair(false);
        if (!kp || kp.publicKey() !== a) throw new Error("test wallet gone");
        setBurner(kp);
      } else {
        void kit().then((k) => k.setWallet(walletId));
      }
      setAddress(a);
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  const viaExtension = useCallback(async () => {
    const k = await kit();
    try {
      const { address: a } = await k.authModal();
      const walletId = k.selectedModule.productId;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ walletId, address: a }));
      setBurner(null);
      setAddress(a);
      return a;
    } catch {
      return null; // closed the modal
    }
  }, []);

  const viaBurner = useCallback(() => {
    const kp = burnerKeypair(true);
    if (!kp) return null;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ walletId: BURNER_ID, address: kp.publicKey() }));
    setBurner(kp);
    setAddress(kp.publicKey());
    return kp.publicKey();
  }, []);

  /** Opens the chooser and resolves with the connected address, or null if dismissed. */
  const connect = useCallback(() => {
    if (!burnerAllowed) return viaExtension();
    return new Promise<string | null>((resolve) => {
      pick.current?.(null);
      pick.current = resolve;
      clearTimeout(closeTimer.current);
      setClosing(false);
      setChoosing(true);
    });
  }, [viaExtension]);

  const choose = useCallback(
    async (how: WalletKind | null) => {
      setClosing(true);
      closeTimer.current = setTimeout(() => {
        setChoosing(false);
        setClosing(false);
      }, 220);
      const done = pick.current;
      pick.current = null;
      const a = how === "burner" ? viaBurner() : how === "extension" ? await viaExtension() : null;
      done?.(a);
    },
    [viaBurner, viaExtension],
  );

  const disconnect = useCallback(async () => {
    localStorage.removeItem(STORAGE_KEY);
    setAddress(null);
    setBurner(null);
    try {
      if (kitPromise) await (await kitPromise).disconnect();
    } catch {
      /* nothing to tear down */
    }
  }, []);

  const signer = useMemo<Signer | null>(() => {
    if (!address) return null;
    if (burner) return burnerSigner(burner);
    return {
      address,
      signTransaction: async (xdr, opts) =>
        (await kit()).signTransaction(xdr, {
          networkPassphrase: opts?.networkPassphrase ?? network.passphrase,
          address,
        }),
    };
  }, [address, burner]);

  const kind: WalletKind | null = address ? (burner ? "burner" : "extension") : null;
  const value = useMemo(() => ({ address, kind, signer, connect, disconnect }), [address, kind, signer, connect, disconnect]);
  return (
    <WalletContext.Provider value={value}>
      {children}
      {choosing && <WalletChooser closing={closing} onChoose={(how) => void choose(how)} />}
    </WalletContext.Provider>
  );
}

function WalletChooser({ onChoose, closing }: { onChoose: (how: WalletKind | null) => void; closing: boolean }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onChoose(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onChoose]);
  return (
    <div className={`chooser-scrim${closing ? " out" : ""}`} onClick={(e) => e.target === e.currentTarget && onChoose(null)}>
      <div className="chooser" role="dialog" aria-modal="true" aria-labelledby="chooser-title">
        <div className="chooser-head">
          <span id="chooser-title" className="mi card-title">
            Connect
          </span>
          <button className="icon-btn" aria-label="Close" onClick={() => onChoose(null)}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </button>
        </div>
        <button ref={first} className="chooser-opt" style={{ ["--k" as string]: 0 }} onClick={() => onChoose("extension")}>
          <span className="t">Stellar wallet</span>
          <span className="d">Varial (formerly Freighter), xBull, Lobstr, Albedo, Hana and more. Set it to Testnet.</span>
        </button>
        <button className="chooser-opt" style={{ ["--k" as string]: 1 }} onClick={() => onChoose("burner")}>
          <span className="t">
            Test wallet in this browser <span className="tag pm">TESTNET</span>
          </span>
          <span className="d">
            No extension needed. A new testnet key is made and kept in this browser, and Friendbot funds it. The
            quickest way to try Curb.
          </span>
        </button>
      </div>
    </div>
  );
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet outside WalletProvider");
  return ctx;
}
