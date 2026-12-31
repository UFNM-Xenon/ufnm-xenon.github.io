// Live search of a public dataset catalogue. The entries are outside text, so they are stripped before use.
export const CATALOGUE = "https://data.transportation.gov/api/catalog/v1";
export const inert = (value, limit = 300) => String(value ?? "").replace(/<[^>]{0,200}>/g, " ").replace(/[<>]/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, limit);

export async function searchCatalogue(words, send = (...args) => fetch(...args)) {
  const query = inert(words, 80).replace(/[^\p{L}\p{N} -]/gu, " ").trim();
  if (query.length < 3) throw new Error("Give two to five plain words.");
  const response = await send(`${CATALOGUE}?${new URLSearchParams({ q: query, limit: "12", only: "datasets" })}`, { signal: AbortSignal.timeout(12000), referrerPolicy: "no-referrer", credentials: "omit" });
  if (!response.ok) throw new Error(`The catalogue returned ${response.status}.`);
  // Only addresses on public-body domains are shown.
  return ((await response.json()).results ?? []).filter(item => /^https:\/\/[a-z0-9.-]+\.(?:gov|us|org)\//i.test(item.permalink ?? "")).slice(0, 7).map(({ resource, metadata, permalink }) => ({ name: inert(resource.name, 140), provider: inert(resource.attribution || metadata?.domain, 90), domain: inert(metadata?.domain, 60), url: permalink,
    description: inert(resource.description, 260), updated: /^\d{4}-\d\d-\d\d/.exec(resource.data_updated_at ?? resource.updatedAt ?? "")?.[0] ?? "", columns: (resource.columns_name ?? []).slice(0, 12).map(item => inert(item, 40)) }));
}
