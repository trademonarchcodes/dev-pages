type Env = { HOSTINGER_API_TOKEN?: string };

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", "Vary": "Accept" } });

const featuredTlds = [
  "com", "com.ng", "ng", "net", "org", "co", "co.uk", "io",
  "ai", "app", "dev", "xyz", "online", "store", "site"
];

export async function onRequest(context: { request: Request; env: Env }): Promise<Response> {
  if (context.request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const token = context.env.HOSTINGER_API_TOKEN || "";
  if (!token) return json({ error: "Domain search is temporarily unavailable." }, 503);
  try {
    const body = await context.request.json() as { query?: string };
    const input = String(body?.query || "").trim().toLowerCase().replace(/^https?:\\/\\//, "").replace(/^www\\./, "").replace(/\\/$/, "");
    if (!input || input.length > 253 || /[^a-z0-9.-]/.test(input)) return json({ error: "Enter a valid domain name." }, 400);

    let name = input;
    let tlds = featuredTlds;
    if (input.includes(".")) {
      const split = input.lastIndexOf(".");
      // Prefer a known multi-part TLD such as com.ng or co.uk.
      const known = featuredTlds.find(tld => input.endsWith("." + tld));
      if (known) {
        name = input.slice(0, -(known.length + 1));
        tlds = [known];
      } else {
        name = input.slice(0, split);
        tlds = [input.slice(split + 1)];
      }
    }
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name) || !tlds.length || tlds.some(tld => !/^[a-z0-9]+(?:\\.[a-z0-9]+)*$/.test(tld))) {
      return json({ error: "Enter a valid name without spaces or special characters." }, 400);
    }

    const upstream = await fetch("https://developers.hostinger.com/api/domains/v1/availability", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ domain: name, tlds, with_alternatives: false })
    });
    const raw = await upstream.text();
    if (!upstream.ok) return json({ error: "Hostinger could not complete the availability check.", upstream_status: upstream.status }, 502);
    let payload: any;
    try { payload = JSON.parse(raw); } catch { return json({ error: "Hostinger returned an unreadable availability response." }, 502); }
    const results = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.result) ? payload.result : [];
    return json({ results });
  } catch {
    return json({ error: "Domain search failed. Please try again." }, 502);
  }
}
