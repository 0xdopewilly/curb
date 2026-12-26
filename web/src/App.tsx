import { useLayoutEffect, useRef } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Footer } from "./components/Footer";
import { useIntroHandoff } from "./components/motion";
import { Nav } from "./components/Nav";
import { useDeployment } from "./config";
import { useDepth } from "./hooks/useDepth";
import { CollateralPage } from "./pages/Collateral";
import { BlendPage } from "./pages/Blend";
import { Docs } from "./pages/Docs";
import { ExitPage } from "./pages/Exit";
import { Home } from "./pages/Home";
import { LendPage } from "./pages/Lend";
import { QueuePage } from "./pages/Queue";

/** Sections that used to live on the home page, and the pages they became. */
const MOVED: Record<string, string> = { "#window": "/exit", "#fuel": "/lend", "#mission": "/queue" };

export function App() {
  const { pathname, hash, key, search } = useLocation();
  const last = useRef(pathname);
  useIntroHandoff();
  useDepth();
  useDeployment(); // the whole tree re-renders when the clock switches

  // Before paint, so a page transition snapshots the new page at the right place.
  useLayoutEffect(() => {
    const samePage = last.current === pathname;
    last.current = pathname;
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    if (target) target.scrollIntoView({ behavior: samePage ? "smooth" : "instant", block: "start" });
    else if (!samePage) window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname, hash, key]);

  if (pathname === "/" && MOVED[hash]) return <Navigate to={MOVED[hash] + search} replace />;

  return (
    <div className="stars">
      <div className="shell">
        <Nav />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/exit" element={<ExitPage />} />
          <Route path="/lend" element={<LendPage />} />
          <Route path="/queue" element={<QueuePage />} />
          <Route path="/collateral" element={<CollateralPage />} />
          <Route path="/blend" element={<BlendPage />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="*" element={<Home />} />
        </Routes>
        <Footer />
      </div>
    </div>
  );
}
