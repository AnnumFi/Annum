"use client";
import { Action } from "@/components/Action";
import { Empty } from "@/components/PageHead";
import { annum, useEngine } from "@/lib/client";
import { dateShort, usdg } from "@/lib/format";
import type { SeriesHolding, SeriesList } from "@/lib/types";
import { seriesName } from "@/lib/split";

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** A wallet's Principal, Yield and unclaimed interest in every series, with what it can do about each: claim the
 *  interest, recombine both halves, and from maturity redeem the Principal. `own` shows the actions. */
export function SeriesHoldings({ address, own }: { address: string | null; own: boolean }) {
  const h = useEngine<{ wallet: string; holdings: SeriesHolding[] }>(address ? `/wallet/${address}/series` : null, 20_000);
  const list = useEngine<SeriesList>("/series", 60_000);
  const byAddr = new Map((list.data?.series ?? []).map((s) => [s.address, s]));
  if (!address) return <Empty label="Principal and Yield" title="Enter an address or connect a wallet to see its Principal and Yield." />;
  if (!h.data) return <Empty label="Principal and Yield" title={h.failed ? "The engine is not answering right now." : "Reading the series."} />;
  if (!h.data.holdings.length) {
    return (
      <Empty label="Principal and Yield" title={list.data && !list.data.deployed ? "No series yet. They appear here once the contracts are live." : "This address holds no Principal or Yield."}>
        <p>A split deposits USDG in Morpho and gives the same amount of both. Each is a token the wallet holds.</p>
      </Empty>
    );
  }
  return (
    <div className="tbl-w">
      <table className="tbl sr-t" id="series-holdings">
        <thead><tr><th>Series</th><th>Principal</th><th>Yield</th><th>Interest to claim</th><th>Redeems for</th><th></th></tr></thead>
        <tbody>
          {h.data.holdings.map((x) => {
            const s = byAddr.get(x.series);
            const both = min(BigInt(x.principal), BigInt(x.yield));
            return (
              <tr key={x.series}>
                <td className="nm">{s ? seriesName(s) : `Ends ${x.date}`}<small>{x.matured ? "Matured" : `Ends ${dateShort(x.maturity)}`}</small></td>
                <td className="big" data-k="Principal">{usdg(x.principal)}</td>
                <td data-k="Yield">{usdg(x.yield)}</td>
                <td data-k="Interest to claim">{usdg(x.claimable, 4)}</td>
                <td data-k="Redeems for">{usdg(x.principalAssets)}</td>
                <td className="sr-a">
                  {own ? (
                    <span className="acts">
                      {BigInt(x.claimable) > 0n ? <Action label="Claim interest" needsDeploy={false} prepare={(wallet) => annum().prepareClaimInterest({ series: x.series, to: wallet })} /> : null}
                      {x.matured && BigInt(x.principal) > 0n ? <Action label="Redeem" needsDeploy={false} prepare={(wallet) => annum().prepareRedeem({ series: x.series, amount: BigInt(x.principal), to: wallet })} /> : null}
                      {!x.matured && both > 0n ? <Action label="Recombine" needsDeploy={false} prepare={(wallet) => annum().prepareRecombine({ series: x.series, amount: both, to: wallet })} /> : null}
                    </span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="tbl-n">Recombine burns equal Principal and Yield and pays their USDG back with all the interest not yet claimed. From maturity, Principal redeems on its own, one USDG a unit plus Morpho&apos;s interest since that day.</p>
    </div>
  );
}
