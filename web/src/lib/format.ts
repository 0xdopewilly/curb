const STROOPS = 10_000_000n;

/** A 7-decimal integer amount as a JS number (display only). */
export function units(stroops: bigint): number {
  return Number(stroops) / Number(STROOPS);
}

/** Parses "12,345.67" into stroops; null if it is not a positive number. */
export function parseUnits(text: string): bigint | null {
  const clean = text.replace(/[,\s_]/g, "");
  if (!/^\d*\.?\d*$/.test(clean) || clean === "" || clean === ".") return null;
  const [whole, frac = ""] = clean.split(".");
  const value = BigInt(whole || "0") * STROOPS + BigInt((frac + "0000000").slice(0, 7));
  return value > 0n ? value : null;
}

export function money(stroops: bigint, digits = 2): string {
  return units(stroops).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function compact(stroops: bigint): string {
  return units(stroops).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

/** A 14-decimal NAV as "1.041279". */
export function navText(price: bigint, decimals = 14, digits = 6): string {
  return (Number(price) / 10 ** decimals).toFixed(digits);
}

export function bpsText(ppm: number): string {
  return `${(ppm / 100).toFixed(1)} bps`;
}

export function pct(bps: number, digits = 0): string {
  return `${(bps / 100).toFixed(digits)}%`;
}

export function duration(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3_600);
  const m = Math.floor((s % 3_600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${s}s`;
}

export function clock(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3_600);
  const m = Math.floor((s % 3_600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function short(address: string, n = 4): string {
  return `${address.slice(0, n)}…${address.slice(-n)}`;
}

const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

/** "MON 09:00 ET" for a unix time, in the desk's fixed UTC offset. */
export function etLabel(unix: number, utcOffsetSecs = -18_000): string {
  const d = new Date((unix + utcOffsetSecs) * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${DAYS[d.getUTCDay()]} ${hh}:${mm} ET`;
}
