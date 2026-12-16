// Downloads of the SDK and the MCP server, from npm's public downloads API. npm counts by UTC day and publishes a day
// once it is over, so the figures run to yesterday. Read at most once an hour (the engine's swr cache).
export const PACKAGES = [
  { name: "annum-sdk", what: "sdk" },
  { name: "annum-mcp", what: "mcp" },
] as const;

const DAY = 86_400_000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export interface PackageDownloads {
  name: string;
  what: string;
  version: string | null;
  publishedAt: string | null;
  /** every download from the first publish through yesterday */
  total: number;
  /** the last seven complete days */
  week: number;
  /** the last 30 complete days, oldest first */
  daily: { day: string; downloads: number }[];
}

type Fetch = typeof fetch;

async function getJson<T>(f: Fetch, url: string): Promise<T> {
  const r = await f(url, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`npm answered ${r.status}`);
  return (await r.json()) as T;
}

export async function packageDownloads(name: string, what: string, f: Fetch = fetch, now = Date.now()): Promise<PackageDownloads> {
  const meta = await getJson<{ time?: Record<string, string>; "dist-tags"?: { latest?: string } }>(f, `https://registry.npmjs.org/${name}`);
  const created = meta.time?.created ?? null;
  const end = day(now - DAY);
  const start30 = day(now - 30 * DAY);
  // the range endpoint reaches back at most 18 months
  const from = created ? day(Math.max(Date.parse(created), now - 540 * DAY)) : start30;
  const [range, point] = await Promise.all([
    getJson<{ downloads?: { day: string; downloads: number }[] }>(f, `https://api.npmjs.org/downloads/range/${start30}:${end}/${name}`),
    from <= end ? getJson<{ downloads?: number }>(f, `https://api.npmjs.org/downloads/point/${from}:${end}/${name}`) : Promise.resolve({ downloads: 0 }),
  ]);
  const daily = (range.downloads ?? []).map((d) => ({ day: d.day, downloads: Number(d.downloads) || 0 }));
  return {
    name,
    what,
    version: meta["dist-tags"]?.latest ?? null,
    publishedAt: created,
    total: Number(point.downloads) || 0,
    week: daily.slice(-7).reduce((s, d) => s + d.downloads, 0),
    daily,
  };
}

export async function downloadsView(f: Fetch = fetch, now = Date.now()) {
  const packages = await Promise.all(PACKAGES.map((p) => packageDownloads(p.name, p.what, f, now)));
  return { at: Math.floor(now / 1000), through: day(now - DAY), packages };
}
