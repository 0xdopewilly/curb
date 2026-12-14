import { useLayoutEffect, useRef } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { Footer } from "./components/Footer";
import { useIntroHandoff } from "./components/motion";
import { Nav } from "./components/Nav";
import { Docs } from "./pages/Docs";
import { Home } from "./pages/Home";

export function App() {
  const { pathname, hash, key } = useLocation();
  const last = useRef(pathname);
  useIntroHandoff();

  // Before paint, so a page transition snapshots the new page at the right place.
  useLayoutEffect(() => {
    const samePage = last.current === pathname;
    last.current = pathname;
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    if (target) target.scrollIntoView({ behavior: samePage ? "smooth" : "instant", block: "start" });
    else if (!samePage) window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname, hash, key]);

  return (
    <div className="stars">
      <div className="shell">
        <Nav />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="*" element={<Home />} />
        </Routes>
        <Footer />
      </div>
    </div>
  );
}
