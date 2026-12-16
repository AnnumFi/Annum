import Link from "next/link";
import { seriesDate, seriesKind, seriesSchedule } from "annum-sdk";
import { Boundary } from "@/components/Boundary";
import { Empty, PageHead, SecHead } from "@/components/PageHead";
import { SplitDesk } from "@/components/app/SplitDesk";
import { YourSeries } from "@/components/app/YourSeries";
import { clock, getSeries } from "@/lib/data";
import { compact, marketName, pct, usdg } from "@/lib/format";
import { NOT_LIVE } from "@/lib/site";
import { sourceText } from "@/lib/split";

export const metadata = { title: "Principal and Yield", description: "Split a Morpho USDG deposit on Robinhood Chain into Principal, one USDG at maturity, and Yield, all the floating interest until then. A series for every month-end and quarter-end." };

export default async function Split({ searchParams }: { searchParams: Promise<{ series?: string }> }) {
  const { series: picked } = await searchParams;
  const now = clock();
  const list = await getSeries();
  const schedule = list.schedule.length ? list.schedule : seriesSchedule(list.at ?? now);
  const shown = list.series.filter((s) => !s.matured);
  return (
    <main id="main" className="pg plate">
      <div className="pg-in">
        <PageHead kicker="Principal and Yield" side="Split a deposit" title={<>One deposit, <em>two halves.</em></>}>
          <p className="deck">Split a Morpho USDG deposit in two. Principal is one USDG at maturity, every unit of it. Yield collects all the floating interest until then, and you can claim it any day. Keep both, or keep the half you want.</p>
        </PageHead>

        <Boundary label="The split desk"><SplitDesk initial={list} initialSeries={picked && /^0x[0-9a-f]{40}$/.test(picked) ? picked : null} now={now} /></Boundary>

        <section className="sec rv" id="series">
          <SecHead title="Every series" side={list.deployed ? `${shown.length} open` : "Opens with the contracts"} />
          {shown.length ? (
            <div className="tbl-w">
              <table className="tbl sr-t" id="series-list">
                <thead><tr><th>Series</th><th>Implied fixed rate</th><th>Principal worth today</th><th>Deposited</th><th className="wl">Where the rate comes from</th><th></th></tr></thead>
                <tbody>
                  {shown.map((s) => (
                    <tr key={s.address}>
                      <td className="nm">{marketName(s.collateralSymbol)}<small>Ends {s.date}, {s.kind}</small></td>
                      <td className="big" data-k="Implied fixed rate">{s.implied.ready ? pct(s.implied.rate) : "n/a"}</td>
                      <td data-k="Principal worth today">{s.principalPrice ? `${usdg(s.principalPrice, 4)} USDG` : "n/a"}</td>
                      <td data-k="Deposited">{compact(s.totalAssets)}</td>
                      <td className="sr-src">{sourceText(s.implied.source)}</td>
                      <td className="sr-a"><Link className="go" href={`/split?series=${s.address}`}>Split <i>&rarr;</i></Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="tbl-n">Principal worth today is one USDG of Principal discounted at the implied rate for the time left. It is not a price anyone has paid. There is no market for these tokens on Annum yet.</p>
            </div>
          ) : (
            <Empty label="Series" title={list.deployed ? "No series is open right now. The keeper creates each one as it comes due." : `${NOT_LIVE}. The dates are already set by the rule.`}>
              <ul className="sr-sch" aria-label="The schedule">
                {schedule.map((t) => <li key={t}><small>{seriesKind(t)}</small>{seriesDate(t)}</li>)}
              </ul>
            </Empty>
          )}
        </section>

        <section className="sec rv" id="yours">
          <SecHead title="Your Principal and Yield" side="Claim, recombine, redeem" />
          <Boundary label="Your series"><YourSeries /></Boundary>
        </section>

        <section className="sec rv">
          <SecHead title="How a split behaves" side="The mechanics" />
          <ol className="notes">
            <li><b>Principal is the deposit, fixed.</b>Each unit redeems for one USDG at maturity, in one step, whatever Morpho&apos;s rate did. After maturity it keeps earning Morpho&apos;s rate until you redeem.</li>
            <li><b>Yield is the interest, floating.</b>It collects every unit of Morpho&apos;s supply interest on its amount until maturity. Claim it any day. Sending Yield to someone else sends only the interest still to come.</li>
            <li><b>Recombine any time.</b>Equal Principal and Yield go back into USDG, with the interest you have not claimed, before or after maturity.</li>
            <li><b>The dates are a rule.</b>A series ends at the close of every month for the next three, and of every quarter for the next four. Anyone can open one once it is due.</li>
          </ol>
          <p className="tbl-n">The implied fixed rate is read on chain from Annum&apos;s own supply pools for the time a series has left, or from Morpho&apos;s 6 hour average while no pool has a price. Every series also publishes it as a feed other contracts can read. A loss written off by the Morpho market falls on the deposit, as it would in Morpho directly. More on the <Link className="lnk" href="/legal/risk">risk page</Link>.</p>
        </section>
      </div>
    </main>
  );
}
