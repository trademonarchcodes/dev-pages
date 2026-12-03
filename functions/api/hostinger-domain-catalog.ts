type Env = { HOSTINGER_API_TOKEN?: string };

export async function onRequest(context: {
  request: Request;
  env: Env;
}): Promise<Response> {
  if (context.request.method !== "GET") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const token = context.env.HOSTINGER_API_TOKEN || "";
  if (!token) {
    return Response.json(
      { error: "Hostinger API token is not configured in Cloudflare Pages production environment." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const upstream = await fetch(
      "https://developers.hostinger.com/api/billing/v1/catalog?category=DOMAIN&name=%2A",
      { headers: { Authorization: "Bearer " + token, Accept: "application/json" } }
    );
    const body = await upstream.text();
    if (!upstream.ok) {
      return Response.json(
        { error: "Hostinger domain catalogue request failed.", upstream_status: upstream.status },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }
    let payload: unknown;
    try { payload = JSON.parse(body); }
    catch {
      return Response.json(
        { error: "Hostinger returned an invalid catalogue response." },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }
    return Response.json(payload, {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=600, stale-while-revalidate=300",
        "Vary": "Accept"
      }
    });
  } catch {
    return Response.json(
      { error: "Could not connect to Hostinger right now." },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
