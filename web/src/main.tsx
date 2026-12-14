import { Buffer } from "buffer";
import "@fontsource/michroma/400.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/host-grotesk/700.css";
import "./styles.css";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { ToastProvider } from "./components/Toasts";
import { WalletProvider } from "./lib/wallet";

// The Stellar SDK expects Node's Buffer.
(globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer;

const queries = new QueryClient({
  defaultOptions: { queries: { retry: 2, refetchOnWindowFocus: true, staleTime: 3_000 } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <WalletProvider>
        <ToastProvider>
          {/* Synchronous route updates, so a page change can run inside a view transition. */}
          <BrowserRouter useTransitions={false}>
            <App />
          </BrowserRouter>
        </ToastProvider>
      </WalletProvider>
    </QueryClientProvider>
  </StrictMode>,
);
