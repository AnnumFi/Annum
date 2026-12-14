import Link from "next/link";
import { GROUPS, SITE } from "@/lib/site";
import { Mark } from "./Icons";

export function Footer() {
  return (
    <footer className="ft">
      <div className="ft-in">
        <div>
          <Link className="brand" href="/"><Mark size={30} /><span>Annum</span></Link>
          <p>Fixed rates on Robinhood Chain, built around Morpho&apos;s USDG markets. Every rate quoted per annum.</p>
        </div>
        {/* four even columns of five: the builder pages share theirs with GitHub and X */}
        {GROUPS.map((g) => (
          <div key={g.title}>
            <span className="mono">{g.title === "Builders" ? "Connect" : g.title}</span>
            <ul>
              {g.links.map((l) => (
                <li key={l.href}><Link href={l.href}>{l.label}</Link></li>
              ))}
              {g.title === "Builders" ? (
                <>
                  <li><a href={SITE.github}>GitHub</a></li>
                  <li><a href={SITE.x}>X</a></li>
                </>
              ) : null}
            </ul>
          </div>
        ))}
      </div>
      <div className="ft-b">
        <div className="ft-bi">
        <p><span className="mono">Own risk</span>Annum is experimental software. Rates and positions can move against you, and tokens and positions can lose all their value. Nothing here is advice or a promise of any return. You use it entirely at your own risk, and not where it is prohibited.</p>
        </div>
      </div>
    </footer>
  );
}
