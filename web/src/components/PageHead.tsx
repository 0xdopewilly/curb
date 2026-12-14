import type { ReactNode } from "react";

/**
 * The top of a console page: index and live status on a ruler, a big title
 * with its index ghosted behind it, and a slot on the right for controls.
 */
export function PageHead({
  index,
  kicker,
  title,
  lede,
  children,
}: {
  index: string;
  kicker: ReactNode;
  title: string;
  lede: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="page-head">
      <span className="ph-ghost mi" aria-hidden="true">
        {index}
      </span>
      <div className="ph-copy">
        <span className="ph-kicker pm">
          <b>{index}</b>
          <i aria-hidden="true" />
          {kicker}
        </span>
        <h1 className="mi">{title}</h1>
        <p className="lede">{lede}</p>
      </div>
      {children && <div className="ph-side">{children}</div>}
      <div className="ph-ruler" aria-hidden="true" />
    </header>
  );
}
