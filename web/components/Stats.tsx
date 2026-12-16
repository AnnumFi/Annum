// The stats page's two drawings, in the site's own line: thin bars for counts over time (the status page's bars, taller),
// and a small trace of a fixed rate against Morpho's floating rate. Both are drawn on the server.
import { frame } from "@/lib/series";

/** Counts over time as bars, one per slot. A slot with nothing is a hairline on the floor, so an empty stretch still
 *  reads as time passing. */
export function Bars({ values, label, from, mid, to, unit }: { values: number[]; label: string; from: string; mid?: string; to: string; unit: string }) {
  const max = Math.max(0, ...values);
  return (
    <figure className="st-ch">
      <div className="st-bars" style={{ gridTemplateColumns: `repeat(${values.length},1fr)` }} role="img" aria-label={label}>
        {values.map((v, i) => (
          <i key={i} className={v ? "on" : undefined} style={v ? { height: `${Math.max(6, (v / max) * 100)}%` } : undefined} title={`${v} ${unit}`}></i>
        ))}
        {max ? <span className="st-top mono">{max.toLocaleString("en-US")}</span> : null}
      </div>
      <div className="up-f mono"><span>{from}</span>{mid ? <span className="hide-s">{mid}</span> : null}<span>{to}</span></div>
    </figure>
  );
}

interface Pt {
  ts: number;
  v: number;
}

/** A path across a 200 x 44 box, placed by time so a shorter series sits where its time is. */
function path(points: Pt[], from: number, to: number, lo: number, hi: number): string {
  if (!points.length) return "";
  const span = hi - lo || 1;
  const x = (ts: number) => (((ts - from) / (to - from || 1)) * 200).toFixed(1);
  const y = (v: number) => (44 - ((v - lo) / span) * 44).toFixed(1);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(p.ts)} ${y(p.v)}`).join(" ");
  // a single reading is drawn as a short tick at its place
  return points.length === 1 ? `${d} L${(Number(x(points[0]!.ts)) - 3).toFixed(1)} ${y(points[0]!.v)}` : d;
}

/** A fixed rate (ink) against Morpho's floating rate (grey) over the same days, in percent a year. The frame is at
 *  least half a point tall, so a rate that barely moves draws as the near flat line it is. */
export function Spark({ fixed, floating, from, to, label }: { fixed: Pt[]; floating: Pt[]; from: number; to: number; label: string }) {
  const raw = frame([...fixed, ...floating].map((p) => p.v));
  const mid = (raw.lo + raw.hi) / 2;
  const f = raw.hi - raw.lo < 0.5 ? { lo: mid - 0.25, hi: mid + 0.25 } : raw;
  if (!fixed.length && !floating.length) return null;
  return (
    <svg className="st-spark" viewBox="0 0 200 44" preserveAspectRatio="none" role="img" aria-label={label}>
      <path className="t-float" d={path(floating, from, to, f.lo, f.hi)} />
      <path className="t-fix" d={path(fixed, from, to, f.lo, f.hi)} />
    </svg>
  );
}

/** A running total over days: the line climbs by each day's count, from where the first day starts to where the last
 *  one ends, with the area under it lightly filled. */
export function Total({ start, opening, days, label, from, to }: { start: number; opening: number; days: { day: number; n: number }[]; label: string; from: string; to: string }) {
  const end = (days.at(-1)?.day ?? start) + 86_400;
  const pts: [number, number][] = [[start, opening]];
  let sum = opening;
  for (const d of days) pts.push([d.day + 86_400, (sum += d.n)]);
  const top = Math.max(1, sum);
  const x = (t: number) => (((t - start) / (end - start || 1)) * 1000).toFixed(1);
  const y = (v: number) => (200 - (v / top) * 184).toFixed(1);
  const line = pts.map(([t, v], i) => `${i ? "L" : "M"}${x(t)} ${y(v)}`).join(" ");
  return (
    <figure className="st-ch st-total">
      <div className="plot">
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-label={label}>
          <path className="st-area" d={`${line} L${x(end)} 200 L${x(start)} 200 Z`} />
          <path className="t-fix" d={line} />
        </svg>
        <span className="st-top mono">{sum.toLocaleString("en-US")}</span>
      </div>
      <div className="up-f mono"><span>{from}</span><span>{to}</span></div>
    </figure>
  );
}
