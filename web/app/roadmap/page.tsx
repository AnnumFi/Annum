import Link from "next/link";
import { PageHead } from "@/components/PageHead";
import { PHASES, STATE_LABEL, phaseId, phaseNo, phaseWord, stateLine } from "@/lib/roadmap";
import { SITE } from "@/lib/site";

export const metadata = { title: "Roadmap", description: "Where fixed rates on Robinhood Chain go next: ten phases for Annum, from Principal and Yield tokens, the first one built, to one term rate for the whole chain, each built in the open." };

const I = (n: number) => ({ ["--i" as string]: n });

export default function Roadmap() {
  return (
    <main id="main" className="pg">
      <div className="pg-in">
        <PageHead kicker="Roadmap" side={`Ten phases · ${stateLine()}`} title={<>Where fixed rates <em>go next.</em></>}>
          <p className="deck">Today Annum fixes the rate of a Morpho USDG loan or deposit on Robinhood Chain. This is what comes after. Ten phases, each built in the open, each listed here before a line of it ships.</p>
        </PageHead>

        <nav className="rm-idx rv" aria-label="The ten phases">
          <span className="mono">In this roadmap</span>
          <ol>
            {PHASES.map((p, i) => (
              <li key={p.name}><a href={`#${phaseId(i)}`}><span className="n">{phaseNo(i)}</span>{p.name}{p.state ? <span className="rm-st" data-state={p.state}>{STATE_LABEL[p.state]}</span> : null}</a></li>
            ))}
          </ol>
        </nav>

        <div className="rm">
          {PHASES.map((p, i) => (
            <section className="rm-ph" id={phaseId(i)} key={p.name} data-state={p.state ?? "planned"}>
              <div className="ch-top mono"><span>Phase {phaseWord(i)}{p.state ? <b className="rm-st" data-state={p.state}>{STATE_LABEL[p.state]}</b> : null}</span><span>{p.about}</span></div>
              <div className="rm-g">
                <div className="rm-t">
                  <span className="rm-n rv">{phaseNo(i)}</span>
                  <h2 className="rv" style={I(1)}>{p.name}</h2>
                </div>
                <ol className="rm-l">
                  {p.parts.map((t, k) => (
                    <li key={t} className="rv" style={I(k + 2)}><span className="mono">{phaseNo(i)}.{k + 1}</span><p>{t}</p></li>
                  ))}
                </ol>
                {p.state && p.href ? <p className="rm-go rv"><Link className="go" href={p.href}>{p.state === "live" ? "Use it" : "See it"} <i>&rarr;</i></Link></p> : null}
              </div>
            </section>
          ))}
        </div>

        <div className="try rv">
          <div>
            <h3>Built in the open.</h3>
            <p>Every phase lands in the public repository first, with its contracts and its tests, and is marked built. It is marked live once its contracts are deployed on Robinhood Chain. A roadmap is a plan, so the order can change.</p>
          </div>
          <div className="ctas"><a className="cta pri" href={SITE.github} target="_blank" rel="noopener noreferrer">Follow the build <i>&rarr;</i></a><Link className="cta" href="/status">Open the status page</Link></div>
        </div>
      </div>
    </main>
  );
}
