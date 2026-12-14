import { useCallback, useState, type MouseEvent } from "react";
import { viewTransition } from "../components/motion";

export type Theme = "night" | "day";

function apply(next: Theme) {
  document.documentElement.dataset.theme = next;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "night" ? "#050506" : "#eeede8");
  try {
    localStorage.setItem("curb.theme", next);
  } catch {
    /* private mode */
  }
}

/** Day and night. The switch washes over the page from the button that was pressed. */
export function useTheme(): [Theme, (e?: MouseEvent) => void] {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme as Theme) ?? "night");
  const toggle = useCallback(
    (e?: MouseEvent) => {
      const next: Theme = theme === "night" ? "day" : "night";
      const root = document.documentElement;
      const x = e?.clientX || innerWidth - 60;
      const y = e?.clientY || 40;
      root.style.setProperty("--vt-x", `${x}px`);
      root.style.setProperty("--vt-y", `${y}px`);
      root.style.setProperty("--vt-r", `${Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))}px`);
      viewTransition("theme", () => {
        setTheme(next);
        apply(next);
      });
    },
    [theme],
  );
  return [theme, toggle];
}
