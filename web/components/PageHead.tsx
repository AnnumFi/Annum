import type { ReactNode } from "react";
import { BackLink } from "./BackLink";

/** The head of an app page: the rule with its two labels, the title and the deck. */
export function PageHead({ kicker, side, title, children }: { kicker: string; side: string; title: ReactNode; children?: ReactNode }) {
  return (
    <header className="ph">
      <BackLink />
      <div className="ch-top mono"><span>{kicker}</span><span>{side}</span></div>
      <h1>{title}</h1>
      {children}
    </header>
  );
}

/** A section's own rule: a title on the left and a small label on the right. */
export function SecHead({ title, side }: { title: string; side?: string }) {
  return (
    <div className="sec-h">
      <h3>{title}</h3>
      {side ? <span className="mono mute">{side}</span> : null}
    </div>
  );
}

/** An empty state: a label, one plain sentence that says why it is empty, and what comes next. */
export function Empty({ label, title, children }: { label: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="mono">{label}</span>
      <div>
        <p className="empty-t">{title}</p>
        {children}
      </div>
    </div>
  );
}
