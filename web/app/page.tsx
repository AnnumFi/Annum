import Link from "next/link";
import { Boundary } from "@/components/Boundary";
import { Trace } from "@/components/Trace";
import { CapSpread } from "@/components/home/CapSpread";
import { EarnLedger } from "@/components/home/EarnLedger";
import { Hero } from "@/components/home/Hero";
import { Rail } from "@/components/home/Rail";
import { Sentence } from "@/components/home/Sentence";
import { clock, getBoard, getBurns, getHistory, getLookback, getVaults } from "@/lib/data";
import { compact, dateShort, fixed, rate, usdg } from "@/lib/format";
import { realizedSeries, wadToPct } from "@/lib/series";
import { SITE, TERM_DAYS } from "@/lib/site";

export const metadata = { alternates: { canonical: SITE.url + "/" } };

const I = (n: number) => ({ ["--i" as string]: n });

export default async function Home() {
  const [board, burns, { vaults }] = await Promise.all([getBoard(), getBurns(), getVaults()]);
  const tokenLive = !!burns.token;
  const now = clock();
  const top = board.rows[0] ?? null;
  const [history, look7, look30, look90, look180] = top
    ? await Promise.all([getHistory(top.id, now - 91 * 86_400), getLookback(top.id, 7), getLookback(top.id, 30), getLookback(top.id, 90), getLookback(top.id, 180)])
    : [null, null, null, null, null];
  const series = history ? realizedSeries(history.points).map((p) => p.apr) : [];
  const lo = series.length ? Math.min(...series) : null;
  const hi = series.length ? Math.max(...series) : null;
  const lent = board.rows.reduce((s, r) => s + BigInt(r.borrowed), 0n);
  const sym = top?.collateral.symbol ?? null;
  const lock90 = look90?.available && look90.lockRate ? look90 : null;
  const looks = [look7, look30, look90, look180];
  const paid = looks.map((l) => (l?.available && l.realizedApr ? l.realizedApr : null));
  const paidMax = Math.max(...paid.map((p) => wadToPct(p) ?? 0), 0.0001);

  return (
    <main id="main">
      <Boundary label="The opening figure"><Hero now={now} /></Boundary>

      <div className="part">
        <Rail />
        <div className="chapters">
          <section className="ch" id="floating">
            <div className="ch-top mono"><span>Chapter one</span><span>Floating</span></div>
            <span className="ch-n rv">01</span>
            <h2 className="rv" style={I(1)}>Every block, your loan gets <em>a new price.</em></h2>
            <p className="lede rv" style={I(2)}>
              {top ? `Morpho's USDG markets on Robinhood Chain have $${compact(lent)} out on loan. ` : "Morpho's USDG markets on Robinhood Chain lend hundreds of millions of dollars. "}
              They work well, with one catch. The rate is set by supply and demand, and it is set again with every block.
              {lo !== null && hi !== null ? ` Over the last ninety days the largest market charged as little as ${lo.toFixed(2)}% and as much as ${hi.toFixed(2)}%, and nobody asked the borrowers first.` : " A loan that is cheap on Monday can be dear by Friday, and nobody asks you first."}
            </p>

            <Boundary label="The size of the market">
              {top ? (
                <div className="pull rv">
                  <div className="pull-n">${compact(lent).replace(/[A-Z]$/, "")}<small>{compact(lent).slice(-1)}</small></div>
                  <p className="figcap"><b>Fig. 2</b>USDG out on loan through Morpho on Robinhood Chain right now, across the {board.rows.length} markets on the rate board. All of it pays a rate that floats.</p>
                </div>
              ) : null}
            </Boundary>

            <Boundary label="The ninety day trace">
              {series.length > 1 ? (
                <figure className="trace rv" id="trace1">
                  <Trace values={series} fix={lock90 ? wadToPct(lock90.lockRate) : null} tag={lock90 ? `${rate(lock90.lockRate)} locked then` : undefined} />
                  <div className="trace-labs">
                    <p className="figcap">
                      <b>Fig. 3</b>Ninety days of the borrow rate on the {sym ?? "largest"} market, day by day: low {lo!.toFixed(2)}, high {hi!.toFixed(2)}.
                      {lock90 ? ` The straight line is the rate a lock taken ninety days ago would have fixed. On 1,000,000 USDG it would have cost ${usdg(lock90.lockedCost, 0)} against ${usdg(lock90.floatingCost, 0)} floating.` : ""}
                    </p>
                    <span className="mono mute">90 days ago &nbsp;&rarr;&nbsp; today</span>
                  </div>
                </figure>
              ) : null}
            </Boundary>

            <div className="after rv">
              <p className="say">Annum does one thing about that. It makes the number stop moving.</p>
              <p>You choose a term. You get one rate for all of it, quoted the way rates have always been quoted. <b>Per annum.</b> Your loan or deposit stays in Morpho the whole time. What changes is that you know the cost on day one, to the cent.</p>
            </div>
          </section>

          <section className="ch" id="lock">
            <div className="ch-top mono"><span>Chapter two</span><span>For borrowers</span></div>
            <span className="ch-n rv">02</span>
            <h2 className="rv" style={I(1)}>Fix what you pay. <em>Edit the sentence.</em></h2>
            <Boundary label="The calculator"><Sentence now={now} /></Boundary>

            <div className="spread-h rv"><h3>How a lock works</h3><span className="mono mute">Fig. 4 &nbsp;/&nbsp; One 30 day lock</span></div>
            <div className="dg-wrap rv">
              <svg className="dg wipe" viewBox="0 0 1000 360" role="img" aria-label="Diagram of a 30 day lock: the floating rate moves above and below a straight fixed line between day 0 and day 30.">
                <line className="ax" x1="40" y1="316" x2="960" y2="316" />
                <g className="tk"><rect x="40" y="312" width="1" height="9" /><rect x="346" y="312" width="1" height="9" /><rect x="653" y="312" width="1" height="9" /><rect x="959" y="312" width="1" height="9" /></g>
                <text x="40" y="342">Day 0</text><text x="346" y="342" textAnchor="middle">Day 10</text><text x="653" y="342" textAnchor="middle">Day 20</text><text x="960" y="342" textAnchor="end">Day 30</text>
                <line className="ld" x1="40" y1="56" x2="40" y2="312" /><line className="ld" x1="300" y1="56" x2="300" y2="118" /><line className="ld" x1="668" y1="56" x2="668" y2="236" /><line className="ld" x1="960" y1="56" x2="960" y2="312" />
                <text className="num" x="40" y="40">1</text><text className="num" x="300" y="40" textAnchor="middle">2</text><text className="num" x="668" y="40" textAnchor="middle">3</text><text className="num" x="960" y="40" textAnchor="end">4</text>
                <path className="t-float" d="M40 196 L62 188 L84 192 L108 170 L130 176 L152 150 L176 158 L198 136 L222 142 L246 122 L270 130 L300 118 L324 134 L346 126 L370 148 L394 140 L418 164 L440 158 L464 182 L488 176 L512 200 L536 194 L560 216 L584 208 L608 228 L632 220 L668 238 L692 226 L716 232 L740 210 L764 216 L788 196 L812 204 L836 186 L860 192 L884 172 L908 180 L932 166 L960 174" />
                <path className="t-fix" d="M40 180 L960 180" />
                <text x="52" y="224" style={{ fill: "var(--ink)" }}>Your fixed rate</text>
                <text x="312" y="108">Floating above</text>
                <text x="680" y="262">Floating below</text>
              </svg>
            </div>
            <ol className="notes rv">
              <li><b>You sign once.</b>The loan stays where it is. Same collateral, same position, same wallet.</li>
              <li><b>Floating runs above your rate.</b>The lock pays you the difference, so your net rate is still the fixed one.</li>
              <li><b>Floating runs below.</b>You pay the difference to the lock. Your net rate is still the fixed one.</li>
              <li><b>The term ends.</b>The lock settles on its own, or renews if you asked it to. Nothing to unwind.</li>
            </ol>

            <div className="try rv" id="one-step">
              <div>
                <h3>Fixed-rate loans in one step.</h3>
                <p>No loan yet? Pick NVDA, TSLA or SPY as collateral, an amount and a term. Your wallet posts the collateral on Morpho, borrows the USDG and locks the rate together. You see the loan to value and the cost of the term before you sign.</p>
              </div>
              <div className="ctas"><Link className="cta pri" href="/loan">Borrow at a fixed rate <i>&rarr;</i></Link></div>
            </div>

            <div className="try rv">
              <div>
                <h3>Try it before the contracts are live.</h3>
                <p>Practice mode starts you with 25,000 practice USDG and no wallet. Lock a rate, earn a fixed one or buy a cap against the live Morpho rates, then watch the position move as the rate moves.</p>
              </div>
              <div className="ctas"><Link className="cta pri" href="/practice">Open practice mode <i>&rarr;</i></Link><Link className="cta" href="/lock">Price a lock</Link></div>
            </div>
          </section>

          <section className="ch" id="earn">
            <div className="ch-top mono"><span>Chapter three</span><span>For lenders</span></div>
            <span className="ch-n rv">03</span>
            <h2 className="rv" style={I(1)}>Know the ending <em>before you begin.</em></h2>

            <div className="facing rv">
              <div className="verso">
                {/*
                  SECOND PICTURE SLOT (Plate II). Portrait 4:5, one photo per edition, same crossfade as the hero.
                  To swap: replace public/plate-night.jpg (night) and public/plate-day.jpg (day).
                */}
                <img id="plate-image-night" className="night" src="/plate-night.jpg" alt="A stone facade at night, a few windows lit" loading="lazy" />
                <img id="plate-image-day" className="day" src="/plate-day.jpg" alt="A stone facade of tall vertical fins under a grey sky" loading="lazy" />
                <p className="figcap"><b>Plate II</b>Ninety days, one line.</p>
              </div>
              <div className="recto">
                <h3>One deposit. One transaction. One figure at the end.</h3>
                <p>Your USDG goes into Morpho and its rate is locked in the same transaction. Before you sign, you see exactly what comes back and on which day.</p>
                <Boundary label="The ledger"><EarnLedger now={now} /></Boundary>
              </div>
            </div>

            <div className="try rv" id="split">
              <div>
                <h3>Or split it in two.</h3>
                <p>The same deposit can become two tokens. Principal is one USDG at the end of the month or the quarter you pick. Yield collects every unit of Morpho&apos;s floating interest until then, claimable any day. Keep both, or keep the half you want, and put them back together whenever you like.</p>
              </div>
              <div className="ctas"><Link className="cta pri" href="/split">Split a deposit <i>&rarr;</i></Link></div>
            </div>
          </section>
        </div>
      </div>

      <section className="caps" id="caps">
        <div className="caps-in">
          <div className="ch-top mono"><span>Chapter four &nbsp;/&nbsp; 04</span><span>Rate caps</span></div>
          <Boundary label="The cap figure"><CapSpread series={series} symbol={sym} /></Boundary>
        </div>
      </section>

      <div className="part">
        <Rail />
        <div className="chapters">
          <section className="ch" id="underneath">
            <div className="ch-top mono"><span>Chapter five</span><span>The mechanics</span></div>
            <span className="ch-n rv">05</span>
            <h2 className="rv" style={I(1)}>What sits <em>under the number.</em></h2>

            <div className="essay rv">
              <div className="body">
                <p>On the surface you see one rate and one button. Underneath is a full interest rate market, the kind banks have run for decades, rebuilt to settle on chain.</p>
                <p>Every lock and every fixed deposit is a fixed for floating swap.<sup>1</sup> You take the fixed side. A rate pool takes the other side and sets the price,<sup>2</sup> and anyone with a view on where rates go can trade against it with margin.<sup>3</sup></p>
                <p>The floating leg needs a referee. Annum reads Morpho&apos;s rate straight from Morpho&apos;s contracts,<sup>4</sup> so the number that settles your lock is the number your loan was actually charged.</p>
                <p>Those who would rather not trade can deposit into a liquidity vault,<sup>5</sup> which stands behind the pools for everyone else.</p>
              </div>
              <ol className="fn">
                <li><span><b>Swap.</b> Two sides exchange a fixed rate for a floating one on the same amount. Only the difference changes hands.</span></li>
                <li><span><b>Rate pool.</b> One per market, side and term. Its liquidity sits in a band around Morpho&apos;s 6 hour average rate and moves with it.</span></li>
                <li><span><b>Margin.</b> In USDG or in stock tokens. A swap that falls below its maintenance margin is liquidated by auction.</span></li>
                <li><span><b>No keeper.</b> The floating side is the change of Morpho&apos;s share price, read in the same transaction. No outside price is pushed in.</span></li>
                <li><span><b>Vaults.</b> USDG spread across the rate pools. A vault takes what its pools take: fees, cap premiums and the pools&apos; side of every swap, which can be a loss.</span></li>
              </ol>
            </div>

            <Boundary label="The four terms">
              <div className="curve3 rv" id="past-terms">
                {TERM_DAYS.map((d, i) => (
                  <div key={d}>
                    <span className="mono mute">{looks[i]?.partial ? `Past ${looks[i]!.coveredDays} days` : `Past ${d} days`}</span>
                    <div className="v">{paid[i] ? rate(paid[i]) : "n/a"}</div>
                    <div className="step" style={{ ["--w" as string]: paid[i] ? Math.max(0.12, ((wadToPct(paid[i]) ?? 0) / paidMax) * 0.88).toFixed(2) : 0.12 }}></div>
                  </div>
                ))}
              </div>
            </Boundary>
            <div className="under-b rv">
              <p className="figcap"><b>Fig. 6</b>What borrowers on the {sym ?? "largest"} market actually paid over the last 7, 30, 90 and 180 days, per annum.{look180?.partial ? ` Its history starts on ${dateShort(look180.from ?? 0)}, so the last figure covers ${look180.coveredDays} days, not 180.` : ""} The rate curve looks the other way: one price for each term ahead, each from its own pool. It opens with the contracts.</p>
              <p className="figcap"><Link className="go" href="/curve">See the curve <i>&rarr;</i></Link></p>
            </div>

            <div className="under-b margin rv">
              <div>
                <h3>Stocks as margin.</h3>
                <div className="tick"><span>NVDA<small>Stock token</small></span><span>TSLA<small>Stock token</small></span><span>SPY<small>Stock token</small></span></div>
                <p>A swap can be backed with the stock tokens that already live on Robinhood Chain, valued on their Chainlink feeds with a haircut. They stay in the position and come back when it ends, unless it is liquidated.</p>
              </div>
              <div className="vault">
                <h3>Vaults behind the pools.</h3>
                <div className="tick"><span>4<small>Terms served</small></span><span>8<small>Pools a vault</small></span><span>10%<small>Kept idle</small></span></div>
                <p>Each market has its own vault. One deposit spreads across that market&apos;s 7, 30, 90 and 180 day pools from the start, so every term has a price once the vault holds USDG.</p>
              </div>
            </div>
          </section>

          <section className="ch" id="liquidity">
            <div className="ch-top mono"><span>Chapter six</span><span>Liquidity</span></div>
            <span className="ch-n rv">06</span>
            <h2 className="rv" style={I(1)}>Stand behind <em>the fixed rate.</em></h2>
            <p className="lede plain rv" style={I(2)}>Every lock, fixed deposit and cap needs someone on the other side. A liquidity vault is that side. Each market has its own, spread across that market&apos;s pools for every term.</p>

            <Boundary label="The vaults">
              {vaults.length ? (
                <div className="tbl-w rv" id="home-vaults">
                  <table className="tbl">
                    <thead><tr><th>Vault</th><th>Holds</th><th>Share price</th><th className="hide-s">Can leave now</th><th className="hide-s">Fees, past week</th></tr></thead>
                    <tbody>
                      {vaults.map((v) => (
                        <tr key={v.vault}>
                          <td className="nm">{v.name.replace(/^Annum Liquidity, /, "")}<small>{v.symbol}{v.depositsPaused ? ", deposits paused" : ""}</small></td>
                          <td className="big">{compact(v.totalAssets)}</td>
                          <td>{fixed(v.sharePrice, 6, 4)}</td>
                          <td className="hide-s">{compact(v.available)}</td>
                          <td className="hide-s">{v.fees.week ? usdg(v.fees.week) : "n/a"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="tbl-n">Read from the vault contracts, in USDG. A vault that holds nothing has no rate to give, so its market&apos;s desks say so until someone deposits.</p>
                </div>
              ) : (
                <p className="tbl-n rv" id="home-vaults">No vault is live yet. Vaults are deployed with the contracts, and their figures show here when they are.</p>
              )}
            </Boundary>

            <div className="try rv">
              <div>
                <h3>What a vault takes.</h3>
                <p>Swap fees, cap premiums and the pools&apos; side of every swap. That side can be a loss: if rates move against the pools&apos; open positions, the share price falls.</p>
              </div>
              <div className="ctas"><Link className="cta pri" href="/liquidity">Provide liquidity <i>&rarr;</i></Link></div>
            </div>
          </section>

          <section className="ch" id="builders">
            <div className="ch-top mono"><span>Chapter seven</span><span>SDK and MCP</span></div>
            <span className="ch-n rv">07</span>
            <h2 className="rv" style={I(1)}>For apps. <em>And for agents.</em></h2>

            <div className="code-sp rv">
              <div className="code">
                <div className="bar mono"><span>lock.ts</span><span>TypeScript</span></div>
                <pre>
                  <span className="l"><span className="k">import</span> {"{ Annum, parseUsdg }"} <span className="k">from</span> &quot;annum-sdk&quot;;</span>
                  <span className="l"> </span>
                  <span className="l"><span className="k">const</span> annum = <span className="k">new</span> Annum({"{ engineUrl }"});</span>
                  <span className="l"> </span>
                  <span className="l"><span className="c">{"// Every live Morpho USDG market, largest first"}</span></span>
                  <span className="l"><span className="k">const</span> board = <span className="k">await</span> annum.board();</span>
                  <span className="l"> </span>
                  <span className="l"><span className="c">{"// Quote a 30 day lock on a 25,000 USDG loan"}</span></span>
                  <span className="l"><span className="k">const</span> quote = <span className="k">await</span> annum.quoteLock({"{"}</span>
                  <span className="l">{"  market: board.rows[0].id,"}</span>
                  <span className="l">{"  term: 30,"}</span>
                  <span className="l">{'  notional: parseUsdg("25000"),'}</span>
                  <span className="l">{"});"}</span>
                  <span className="l"> </span>
                  <span className="l">quote.todayApr;    <span className="c">{"// Morpho's rate now"}</span></span>
                  <span className="l">quote.costAtToday; <span className="c">{"// the term at that rate"}</span></span>
                  <span className="l">quote.lockedRate;  <span className="c">{"// once the pools are live"}</span></span>
                  <span className="l"> </span>
                  <span className="l"><span className="c">{"// Unsigned transactions for the user's wallet"}</span></span>
                  <span className="l"><span className="k">const</span> txs = <span className="k">await</span> annum.prepareLock(order);</span>
                </pre>
              </div>
              <div className="side">
                <h3>The whole market, as functions.</h3>
                <p>The rate board, the history, quotes, the curve and unsigned transactions for every action. The SDK is typed end to end and computes the same integers the contracts do.</p>
                <div className="cmd"><span>annum-sdk</span><span>TypeScript</span></div>
                <div className="cmd" style={{ marginTop: 8 }}><span>annum-mcp</span><span>MCP server</span></div>
                <ul className="tools">
                  <li><span>rate_board</span><span>Every live market&apos;s rate</span></li>
                  <li><span>lookback</span><span>What a lock would have saved</span></li>
                  <li><span>quote_lock</span><span>Price a lock on a loan</span></li>
                  <li><span>prepare_lock</span><span>Build the transactions</span></li>
                </ul>
                <p style={{ fontSize: 13 }}>The MCP server hands these tools to AI agents. It never holds a key: every prepared transaction goes to the user&apos;s own wallet to sign. Both packages publish with the launch.</p>
              </div>
            </div>
          </section>

          <section className="ch" id="token">
            <div className="ch-top mono"><span>Chapter eight</span><span>Token</span></div>
            <span className="ch-n rv">08</span>
            <div className="tok rv" style={I(1)}>
              {tokenLive ? <h2>Live on Pons, with a <em>buyback and burn.</em></h2> : <h2>Launching on Pons, with a <em>buyback and burn.</em></h2>}
              <div>
                {tokenLive ? (
                  <p>$ANNUM is live on Pons on Robinhood Chain. It is bought back and burned through a contract with no owner and no withdrawal. Every burn lowers the total supply by exactly what was burned.</p>
                ) : (
                  <p><b className="tk-st">Not launched yet.</b> $ANNUM launches on Pons on Robinhood Chain. Once it is live, ANNUM is bought back and burned through a contract with no owner and no withdrawal, and every burn lowers the total supply by exactly what was burned.</p>
                )}
                <div className="ctas"><Link className="cta pri" href="/token">The token and its burn log <i>&rarr;</i></Link></div>
              </div>
            </div>
            <p className="colo rv">Every rate in this issue is quoted per annum. That is where the name comes from.</p>
          </section>
        </div>
      </div>
    </main>
  );
}
