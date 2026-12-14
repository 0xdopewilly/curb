import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { deploymentFor, useDeployment } from "../config";
import { poolQuery, scheduleQuery, ticketsQuery } from "./useChain";

/** Each star layer drifts at its own share of the scroll; offsets wrap at the tile size so the layers stay small. */
const LAYERS = [
  { name: "--far", rate: 0.04, tile: 260 },
  { name: "--mid", rate: 0.1, tile: 460 },
  { name: "--near", rate: 0.2, tile: 820 },
] as const;

const SURFACES = ".card, .module, .dock, .wordmark";

/**
 * Depth for the whole app:
 * - the fixed space behind the page (index.html's `.space`) parallaxes with
 *   scroll and, a little, with the pointer;
 * - consoles carry a soft light that follows the pointer across them;
 * - the other demo clock's pool is fetched in the background, so switching
 *   clocks rolls straight to its numbers.
 */
export function useDepth() {
  useEffect(() => {
    const root = document.documentElement;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let px = 0;
    let py = 0;
    const paint = () => {
      frame = 0;
      const y = window.scrollY;
      for (const l of LAYERS) root.style.setProperty(l.name, `${(-(y * l.rate) % l.tile).toFixed(1)}px`);
      root.style.setProperty("--px", px.toFixed(3));
      root.style.setProperty("--py", py.toFixed(3));
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      px = (e.clientX / innerWidth) * 2 - 1;
      py = (e.clientY / innerHeight) * 2 - 1;
      queue();
      const el = (e.target as Element | null)?.closest?.<HTMLElement>(SURFACES);
      if (el) {
        const r = el.getBoundingClientRect();
        el.style.setProperty("--mx", `${(e.clientX - r.left).toFixed(0)}px`);
        el.style.setProperty("--my", `${(e.clientY - r.top).toFixed(0)}px`);
        // Console cards on the home page lean toward the pointer.
        if (el.classList.contains("module")) {
          el.style.setProperty("--tx", (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
          el.style.setProperty("--ty", (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
        }
      }
    };
    paint();
    if (still) return;
    addEventListener("scroll", queue, { passive: true });
    addEventListener("pointermove", onMove, { passive: true });
    return () => {
      removeEventListener("scroll", queue);
      removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  const qc = useQueryClient();
  const d = useDeployment();
  useEffect(() => {
    const other = deploymentFor(d.schedule === "weekly" ? "rapid" : "weekly");
    if (!other) return;
    const t = setTimeout(() => {
      void qc.prefetchQuery(poolQuery(other));
      void qc.prefetchQuery(scheduleQuery(other));
      void qc.prefetchQuery(ticketsQuery(other));
    }, 2_500);
    return () => clearTimeout(t);
  }, [qc, d]);
}
