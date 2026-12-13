import Link from "next/link";

export const metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <main id="main" className="pg">
      <div className="pg-in nf">
        <div className="ch-top mono"><span>404</span><span>Not in this issue</span></div>
        <header className="ph" style={{ paddingTop: 0 }}>
          <h1>This page is <em>not here.</em></h1>
          <p className="deck">The address may be mistyped, or the page may have moved. The rate board is always a good place to start again.</p>
          <div className="ctas"><Link className="cta pri" href="/markets">Open the rate board <i>&rarr;</i></Link><Link className="cta" href="/">Back to the front page</Link></div>
        </header>
      </div>
    </main>
  );
}
