// Curb's motion kit: springs, rolls and flips on transform and opacity, so nothing lays out twice.
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useDeployment, withClock } from "../config";

export const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const DIGITS = [..."0123456789"];

const Digit = memo(function Digit({ d, p }: { d: number; p: number }) {
  // Mounts on 0 and rolls to its digit, so a new column counts up instead of popping in.
  // Reading layout first gives the transition a starting point without waiting a frame.
  const ref = useRef<HTMLSpanElement>(null);
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => {
    void ref.current?.offsetHeight;
    setMounted(true);
  }, []);
  return (
    <span className="tk-col">
      <span ref={ref} className="tk-strip" style={{ transform: `translateY(${mounted ? -d * 10 : 0}%)`, transitionDelay: `${p * 28}ms` }}>
        {DIGITS.map((n) => (
          <span key={n}>{n}</span>
        ))}
      </span>
    </span>
  );
});

/**
 * A number that rolls like an odometer. Columns are matched from the right,
 * so 99.99 -> 104.09 turns the wheels a counter would. "…" shows a loading bar.
 */
export const Ticker = memo(function Ticker({ value, className = "", style }: { value: string; className?: string; style?: CSSProperties }) {
  if (value === "…") return <Skel />;
  const chars = [...value];
  return (
    <span className={`ticker ${className}`} style={style}>
      <span className="sr-only">{value}</span>
      <span className="tk-ghost" aria-hidden="true">
        {/* Each digit is sized like a wheel: as wide as the widest digit, so the row fits exactly. */}
        {chars.map((c, i) =>
          DIGITS.includes(c) ? (
            <span key={i} className="tk-gd">
              {DIGITS.map((n) => (
                <span key={n}>{n}</span>
              ))}
            </span>
          ) : (
            c
          ),
        )}
      </span>
      <span className="tk-row" aria-hidden="true">
        {chars.map((c, i) => {
          const fromRight = chars.length - i;
          const d = DIGITS.indexOf(c);
          return d < 0 ? (
            <span key={`c${fromRight}`} className="tk-ch">
              {c}
            </span>
          ) : (
            <Digit key={`d${fromRight}`} d={d} p={i} />
          );
        })}
      </span>
    </span>
  );
});

/** Split-flap: when the text changes, the new text flips down into place. */
export const Flap = memo(function Flap({ text, className = "" }: { text: string; className?: string }) {
  return (
    <span className={`flap-box ${className}`}>
      <span key={text} className="flap">
        {text}
      </span>
    </span>
  );
});

/** A button label that slides up into place when it changes. */
export function Swap({ text, busy }: { text: string; busy?: boolean }) {
  return (
    <span key={text} className="swap">
      {busy && <span className="orbit-spin" aria-hidden="true" />}
      {text}
    </span>
  );
}

/** A loading bar in place of a value. */
export function Skel({ w = "5ch" }: { w?: string }) {
  return <span className="skel" style={{ width: w }} role="img" aria-label="Loading" />;
}

/** Adds `in` to the element the first time it scrolls into view. */
export function useInView<T extends Element>(margin = "0px 0px -8% 0px") {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          el.classList.add("in");
          io.disconnect();
        }
      },
      { rootMargin: margin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [margin]);
  return ref;
}

/**
 * A pill that slides between the options of a segmented control. Put the
 * returned ref on a `.seg` container; the child with class `on` is the target.
 */
export function useIndicator<T extends HTMLElement>(active: unknown) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const on = el.querySelector<HTMLElement>(":scope > .on");
      if (!on) return el.style.setProperty("--ind-o", "0");
      el.style.setProperty("--ind-x", `${on.offsetLeft}px`);
      el.style.setProperty("--ind-y", `${on.offsetTop}px`);
      el.style.setProperty("--ind-w", `${on.offsetWidth}px`);
      el.style.setProperty("--ind-h", `${on.offsetHeight}px`);
      el.style.setProperty("--ind-o", "1");
    };
    place();
    // The first placement does not slide; every later one does.
    const raf = requestAnimationFrame(() => el.classList.add("ind-ready"));
    const ro = new ResizeObserver(place);
    ro.observe(el);
    for (const child of el.children) ro.observe(child);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [active]);
  return ref;
}

type Kind = "page" | "theme" | "clock";

/** Runs a DOM update inside a view transition when the browser has them. */
export function viewTransition(kind: Kind, update: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
  if (!doc.startViewTransition || reducedMotion()) return update();
  const root = document.documentElement;
  root.classList.add(`vt-${kind}`);
  const t = doc.startViewTransition(() => flushSync(update));
  void t.finished.finally(() => root.classList.remove(`vt-${kind}`));
}

/** A router link that moves between pages with a view transition; same-page links scroll. */
export function PageLink({ to: path, className, children, ...rest }: { to: string; className?: string; children: ReactNode } & Record<string, unknown>) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useDeployment(); // re-render when the clock switches, so the link keeps it
  const to = withClock(path);
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    const target = new URL(to, location.href);
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (target.pathname === pathname) return;
    e.preventDefault();
    viewTransition("page", () => navigate(to));
  };
  return (
    <Link to={to} className={className} onClick={onClick} {...rest}>
      {children}
    </Link>
  );
}

/**
 * The first paint (index.html) starts the intro animations before the app
 * loads. When React swaps in its own nodes, seek their intro to the same
 * moment so nothing restarts.
 */
export function useIntroHandoff() {
  useLayoutEffect(() => {
    const w = window as { __curbBoot?: number };
    const t0 = w.__curbBoot;
    if (t0 === undefined) return;
    delete w.__curbBoot;
    const elapsed = performance.now() - t0;
    // The intro, plus the loops the first paint already had running (planet drift, stars, live dot).
    for (const a of document.getAnimations())
      if (a instanceof CSSAnimation && /^(intro-|float$|twinkle$|pulse$)/.test(a.animationName)) a.currentTime = elapsed;
  }, []);
}
