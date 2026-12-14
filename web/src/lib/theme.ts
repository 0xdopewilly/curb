import { useCallback, useState } from "react";

export type Theme = "night" | "day";

export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(
    () => (document.documentElement.dataset.theme as Theme) ?? "night",
  );
  const toggle = useCallback(() => {
    setTheme((t) => {
      const next: Theme = t === "night" ? "day" : "night";
      document.documentElement.dataset.theme = next;
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "night" ? "#050506" : "#eeede8");
      try {
        localStorage.setItem("curb.theme", next);
      } catch {
        /* private mode */
      }
      return next;
    });
  }, []);
  return [theme, toggle];
}
