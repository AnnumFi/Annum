import Link from "next/link";
import { Boundary } from "@/components/Boundary";
import { Empty, PageHead, SecHead } from "@/components/PageHead";
import { Refresh } from "@/components/Refresh";
import { Bars, Spark, Total } from "@/components/Stats";
import { clock, getStatsDownloads, getStatsPractice, getStatsRates } from "@/lib/data";
import { ago, dateShort, marketName, num, pct } from "@/lib/format";
import { wadToPct } from "@/lib/series";
import type { StatsPractice, StatsRates } from "@/lib/types";

export const metadata = { title: "Stats", description: "Annum's fixed rates beside Morpho's floating rate, downloads of the SDK and the MCP server, and the practice trades opened on the site, as they stand." };

const KIND = [
  ["lock", "Lock a rate"],
  ["earn", "Earn a fixed rate"],
  ["cap", "Rate cap"],
] as const;

const WHAT: Record<string, string> = { sdk: "The TypeScript SDK", mcp: "The MCP server for agents" };

const pts = (xs: { ts: number; rate: string }[]) => xs.map((p) => ({ ts: p.ts, v: wadToPct(p.rate) ?? 0 }));

/** The lowest fixed rate to borrow and the highest to lend, across every pool. */
function extremes(r: StatsRates) {
  type Pick = { rate: bigint; sym: string | null; days: number; floating: string | null };
  let lo = null as Pick | null;
  let hi = null as Pick | null;
  for (const m of r.markets)
    for (const t of m.terms) {
      if (t.borrow?.rate && (!lo || BigInt(t.borrow.rate) < lo.rate)) lo = { rate: BigInt(t.borrow.rate), sym: m.label, days: t.days, floating: m.borrowApr };
      if (t.supply?.rate && (!hi || BigInt(t.supply.rate) > hi.rate)) hi = { rate: BigInt(t.supply.rate), sym: m.label, days: t.days, floating: m.supplyApr };
    }
  return { lo, hi };
}

const TERMS = [7, 30, 90, 180] as const;
/** The term whose fixed rate the chart draws. */
const CHART_DAYS = 30;

/** Every market in one table: the fixed rate to borrow for each term, Morpho's rates now and the last 7 days. On a
 *  phone each row becomes a card with the four terms in a small grid. */
function RateTable({ r, now }: { r: StatsRates; now: number }) {
  return (
    <div className="tbl-w">
      <table className="tbl st-rt">
        <thead>
          <tr><th>Market</th>{TERMS.map((d) => <th key={d}>{d} days</th>)}<th>Morpho now</th><th>Last 7 days</th></tr>
        </thead>
        <tbody>
          {r.markets.map((m) => {
            const name = marketName(m.label);
            const t = (d: number) => m.terms.find((x) => x.days === d);
            const chart = t(CHART_DAYS)?.history.borrow ?? [];
            return (
              <tr key={m.id}>
                <td className="nm st-nm"><Link href={`/markets/${m.id}`}>{name}</Link><small>Fixed to borrow</small></td>
                {TERMS.map((d) => {
                  const rate = t(d)?.borrow?.rate;
                  return <td key={d} className={rate ? "big st-t" : "mu st-t"}><small className="st-l">{d} days</small>{rate ? pct(rate) : "Reading"}</td>;
                })}
                <td className="st-fl"><small className="st-l">Morpho now</small>{pct(m.borrowApr)}<small>{pct(m.supplyApr)} to lend</small></td>
                <td className="st-sp"><Spark fixed={pts(chart)} floating={m.floating.map((p) => ({ ts: p.ts, v: wadToPct(p.borrow) ?? 0 }))} from={r.from} to={now} label={`${name}, the ${CHART_DAYS} day fixed rate to borrow against Morpho's borrow rate over the last 7 days`} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Practice({ p, symbol }: { p: StatsPractice | null; symbol: (id: string) => string | null }) {
  const hourly = p?.hourly.map((h) => h.trades) ?? Array<number>(24).fill(0);
  const daily = p?.daily.map((d) => d.trades) ?? Array<number>(30).fill(0);
  const any = !!p && p.trades.all > 0;
  const most = (xs: number[]) => Math.max(1, ...xs);
  return (
    <>
      {any ? (
        <div className="ans four" id="practice-counts">
          <div><span className="mono">Today</span><div className="v">{num(p!.trades.today)}</div><p className="s">Practice trades opened since midnight UTC.</p></div>
          <div><span className="mono">Last 7 days</span><div className="v">{num(p!.trades.week)}</div><p className="s">Opened in practice mode over the past week.</p></div>
          <div><span className="mono">All time</span><div className="v">{num(p!.trades.all)}</div><p className="s">Every practice trade since counting began.</p></div>
          <div><span className="mono"><span className="live-dot"></span>Open now</span><div className="v">{num(p!.open)}</div><p className="s">Opened, not yet ended, and still inside their term.</p></div>
        </div>
      ) : null}
      <div className="cols two st-two">
        <div>
          <span className="mono mute">The last 24 hours, by the hour</span>
          <Bars values={hourly} label="Practice trades opened in each of the last 24 hours" from="24 hours ago" mid="12 hours ago" to="Now" unit="practice trades" />
        </div>
        <div>
          <span className="mono mute">The last 30 days, by the day</span>
          <Bars values={daily} label="Practice trades opened on each of the last 30 days" from={p ? dateShort(p.daily[0]!.ts) : "30 days ago"} mid="15 days ago" to="Today" unit="practice trades" />
        </div>
      </div>
      {any ? (
        <div className="cols st-three">
          <div>
            <span className="mono mute">By kind</span>
            <ul className="st-ls">
              {KIND.map(([k, name]) => (
                <li key={k}><div><span>{name}</span><span>{num(p!.byKind[k])}</span></div><i style={{ transform: `scaleX(${p!.byKind[k] / p!.trades.all})` }}></i></li>
              ))}
            </ul>
          </div>
          <div>
            <span className="mono mute">By term</span>
            <ul className="st-ls">
              {p!.byTerm.map((t) => (
                <li key={t.days}><div><span>{t.days} days</span><span>{num(t.trades)}</span></div><i style={{ transform: `scaleX(${t.trades / most(p!.byTerm.map((x) => x.trades))})` }}></i></li>
              ))}
            </ul>
          </div>
          <div>
            <span className="mono mute">Most opened</span>
            <ul className="st-ls">
              {p!.popular.slice(0, 4).map((x) => (
                <li key={x.market + x.days}><div><span>{marketName(symbol(x.market))}, {x.days} days</span><span>{num(x.trades)}</span></div><i style={{ transform: `scaleX(${x.trades / p!.popular[0]!.trades})` }}></i></li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div className="try st-try">
          <div>
            <h3>Every practice trade, counted as it happens.</h3>
            <p>Practice mode opens a lock, a fixed deposit or a cap with practice USDG against the live Morpho rate. Each one is counted here by its kind, market and term, with no wallet and nothing that says who opened it.</p>
          </div>
          <div className="ctas"><Link className="cta pri" href="/practice">Open a practice position <i>&rarr;</i></Link></div>
        </div>
      )}
      <p className="tbl-n">A practice trade is a position opened in practice mode with practice USDG, and it never reaches the chain. Open means not yet ended and still inside its term.</p>
    </>
  );
}

export default async function Stats() {
  const [rates, downloads, practice] = await Promise.all([getStatsRates(), getStatsDownloads(), getStatsPractice()]);
  const now = clock();
  const { lo, hi } = rates ? extremes(rates) : { lo: null, hi: null };
  const pkgs = downloads.packages;
  const total = pkgs.reduce((s, p) => s + p.total, 0);
  // the running total starts on the day the first package was published (or 30 days back, from what came before)
  const first = Math.min(...pkgs.map((p) => (p.publishedAt ? Date.parse(p.publishedAt.slice(0, 10)) / 1000 : 0)));
  const days = (pkgs[0]?.daily ?? []).map((d, i) => ({ day: Date.parse(d.day) / 1000, n: pkgs.reduce((s, p) => s + (p.daily[i]?.downloads ?? 0), 0) })).filter((d) => d.day >= first);
  const opening = total - days.reduce((s, d) => s + d.n, 0);
  const updated = rates ? Math.max(0, ...rates.markets.flatMap((m) => m.terms.flatMap((t) => [t.borrow?.rateAt ?? 0, t.supply?.rateAt ?? 0]))) : 0;
  const symbol = (id: string) => rates?.markets.find((m) => m.id === id)?.label ?? null;
  const markets = rates?.markets.length ?? 0;

  return (
    <main id="main" className="pg plate">
      <Refresh every={60} />
      <div className="pg-in">
        <PageHead kicker="Stats" side={markets ? `${markets} markets · 4 terms` : "Fixed rates, downloads, practice"} title={<>The record, <em>in numbers.</em></>}>
          <p className="deck">Annum&apos;s fixed rates beside Morpho&apos;s floating rate, how often builders download the SDK and the MCP server, and the practice trades opened on this site. Read from the chain, from npm and from the engine.</p>
        </PageHead>

        <Boundary label="The headline figures">
          <div className="ans four" id="stats-figures">
            <div><span className="mono">Markets</span><div className="v">{markets ? num(markets) : "n/a"}</div><p className="s">{markets ? `Each with fixed rates for 7, 30, 90 and 180 days. Every pool has its rate feed deployed, and it publishes once the pool holds liquidity.` : "The engine did not answer just now."}</p></div>
            <div><span className="mono">Fixed to borrow from</span><div className="v">{lo ? pct(lo.rate) : "n/a"}</div><p className="s">{lo ? `The lowest fixed rate to borrow, on ${marketName(lo.sym)} for ${lo.days} days. Morpho charges ${pct(lo.floating)} there now.` : "Shown once the pools are read."}</p></div>
            <div><span className="mono">Fixed to lend up to</span><div className="v">{hi ? pct(hi.rate) : "n/a"}</div><p className="s">{hi ? `The highest fixed rate to lend, on ${marketName(hi.sym)} for ${hi.days} days. Morpho pays ${pct(hi.floating)} there now.` : "Shown once the pools are read."}</p></div>
            <div><span className="mono">Downloads</span><div className="v">{pkgs.length ? num(total) : "n/a"}</div><p className="s">{pkgs.length ? `The SDK and the MCP server, from npm since they were published, through ${dateShort(Date.parse(downloads.through!) / 1000)}.` : "npm did not answer just now."}</p></div>
          </div>
        </Boundary>

        <section className="sec rv" id="rates">
          <SecHead title="Fixed against floating" side={updated ? `Updated ${ago(updated, now)}` : "Reading the pools"} />
          <Boundary label="The fixed rates">
            {rates?.markets.length ? (
              <>
                <div className="keys st-keys"><span><i className="k2"></i>Fixed to borrow, {CHART_DAYS} days</span><span><i></i>Morpho borrow rate</span></div>
                <RateTable r={rates} now={now} />
                <p className="tbl-n">Each fixed rate is its pool&apos;s own rate, Morpho&apos;s 6 hour average moved by what fixed-rate traders do, and the pool&apos;s rate feed publishes it on chain once the pool holds liquidity. The chart sets the {CHART_DAYS} day fixed rate against what Morpho charged borrowers over the last 7 days.</p>
              </>
            ) : (
              <Empty label="Fixed rates" title="The fixed rates are not answering right now.">
                <p>This section reads each pool and Morpho&apos;s live rate through the engine. It returns as soon as the engine does.</p>
              </Empty>
            )}
          </Boundary>
        </section>

        <section className="sec rv" id="downloads">
          <SecHead title="The SDK and the MCP server" side="From npm, read every hour" />
          <Boundary label="The downloads">
            {pkgs.length ? (
              <>
                <div className="tbl-w">
                  <table className="tbl">
                    <thead><tr><th>Package</th><th className="hide-s">Version</th><th>Last 7 days</th><th>Since published</th></tr></thead>
                    <tbody>
                      {pkgs.map((p) => (
                        <tr key={p.name}>
                          <td className="nm"><a className="lnk" href={`https://www.npmjs.com/package/${p.name}`} target="_blank" rel="noopener noreferrer">{p.name}</a><small>{WHAT[p.what] ?? "Package"}{p.publishedAt ? `, first published ${dateShort(Date.parse(p.publishedAt) / 1000)}` : ""}</small></td>
                          <td className="hide-s">{p.version ?? "n/a"}</td>
                          <td className="big">{num(p.week)}</td>
                          <td className="big">{num(p.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {days.length ? (
                  <div className="st-one">
                    <span className="mono mute">Downloads so far, both packages together</span>
                    <Total start={days[0]!.day} opening={opening} days={days} label="Running total of downloads of annum-sdk and annum-mcp since the first publish" from={dateShort(days[0]!.day)} to="Yesterday" />
                  </div>
                ) : null}
                <p className="tbl-n">npm counts downloads by UTC day and publishes each day once it is over, so these run to yesterday. A download is any install, by a person, a build server or a mirror.</p>
              </>
            ) : (
              <Empty label="Downloads" title="npm did not answer just now.">
                <p>The engine asks npm once an hour and keeps the last answer. This section returns with the next one.</p>
              </Empty>
            )}
          </Boundary>
        </section>

        <section className="sec rv" id="practice">
          <SecHead title="Practice trades" side="Practice mode, practice USDG" />
          <Boundary label="The practice counts"><Practice p={practice} symbol={symbol} /></Boundary>
        </section>
      </div>
    </main>
  );
}
