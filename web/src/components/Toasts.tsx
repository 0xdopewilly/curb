import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

interface Toast {
  id: number;
  text: string;
  href?: string;
  error?: boolean;
  leaving?: boolean;
}

const OUT_MS = 320;

type Push = (t: Omit<Toast, "id">) => void;
const ToastContext = createContext<Push>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback<Push>((t) => {
    const id = Date.now() + Math.random();
    const life = t.error ? 9_000 : 6_500;
    setToasts((all) => [...all.slice(-2), { ...t, id }]);
    setTimeout(() => setToasts((all) => all.map((x) => (x.id === id ? { ...x, leaving: true } : x))), life - OUT_MS);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), life);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast${t.error ? " err" : ""}${t.leaving ? " out" : ""}`}
            style={{ ["--life" as string]: `${(t.error ? 9_000 : 6_500) - OUT_MS}ms` }}
          >
            {t.text}{" "}
            {t.href && (
              <a href={t.href} target="_blank" rel="noreferrer">
                View transaction
              </a>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
