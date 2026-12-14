// Mirror of contracts/issuer-desk/src/schedule.rs, so the dial and the
// countdowns move every second without asking the chain. The desk contract
// stays the authority: the app reads its schedule and only re-derives times.

import type { Schedule } from "../contracts/desk";

const DAY = 86_400;

export type Calendar =
  | { kind: "weekly"; offset: number; open: number; close: number }
  | { kind: "rapid"; period: number; open: number; settle: number };

export interface Window {
  opensAt: number;
  closesAt: number;
}

export function fromSchedule(s: Schedule): Calendar {
  if (s.tag === "Weekly") {
    const w = s.values[0];
    return { kind: "weekly", offset: Number(w.utc_offset_secs), open: w.open_secs, close: w.close_secs };
  }
  const r = s.values[0];
  return { kind: "rapid", period: Number(r.period_secs), open: Number(r.open_secs), settle: Number(r.settle_secs) };
}

/** US fund hours, used until the desk's own schedule has loaded. */
export const US_FUND_HOURS: Calendar = { kind: "weekly", offset: -18_000, open: 9 * 3_600, close: 16 * 3_600 };

const isBusinessDay = (day: number) => (((day + 3) % 7) + 7) % 7 < 5;

/** The window open at `at`, or the next one to open after it. */
export function windowAt(c: Calendar, at: number): Window {
  if (c.kind === "rapid") {
    let start = at - (at % c.period);
    if (at - start >= c.open) start += c.period;
    return { opensAt: start, closesAt: start + c.open };
  }
  let day = Math.floor((at + c.offset) / DAY);
  for (;;) {
    if (isBusinessDay(day)) {
      const closesAt = day * DAY + c.close - c.offset;
      if (closesAt > at) return { opensAt: day * DAY + c.open - c.offset, closesAt };
    }
    day += 1;
  }
}

export function isOpen(c: Calendar, at: number): boolean {
  const w = windowAt(c, at);
  return w.opensAt <= at && at < w.closesAt;
}

export function settlesAt(c: Calendar, at: number): number {
  if (c.kind === "rapid") return at + c.settle;
  let day = Math.floor((at + c.offset) / DAY) + 1;
  while (!isBusinessDay(day)) day += 1;
  return day * DAY + c.open - c.offset;
}

/** Hours since local Monday 00:00 (0 to 168), for the week dial. */
export function hourOfWeek(c: Calendar, at: number): number {
  const offset = c.kind === "weekly" ? c.offset : -18_000;
  const local = at + offset;
  const day = Math.floor(local / DAY);
  const weekday = (((day + 3) % 7) + 7) % 7; // Monday = 0
  return weekday * 24 + (local - day * DAY) / 3_600;
}

/** Unix time of the hour-of-week `how` in the week containing `at`. */
export function atHourOfWeek(c: Calendar, at: number, how: number): number {
  return Math.round(at + (how - hourOfWeek(c, at)) * 3_600);
}
