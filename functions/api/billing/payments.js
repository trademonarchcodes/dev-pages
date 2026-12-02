const DEFAULT_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN";
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});

export async function onRequestGet({ request, env }) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return json({ error: "Request origin rejected." }, 403);
  }

  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Please sign in." }, 401);
  if (!env.DB) return json({ error: "Payment history database is not configured." }, 503);
  const supabaseUrl = env.SUPABASE_URL || "https://xkkczzhjffocfywjlukr.supabase.co";
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY;

  try {
    const authController = new AbortController();
    const authTimer = setTimeout(() => authController.abort(), 8000);
    let auth, user;
    try {
      auth = await fetch(supabaseUrl.replace(/\/$/, "") + "/auth/v1/user", {
        headers: { apikey: publishableKey, Authorization: "Bearer " + token },
        signal: authController.signal
      });
      if (!auth.ok) return json({ error: "Your session has expired. Please sign in again." }, 401);
      user = await auth.json();
    } finally {
      clearTimeout(authTimer);
    }
    if (!user?.id) return json({ error: "Could not verify your account." }, 401);

    // Hosting setup/renewal payments and Hostinger registrar orders are kept
    // in separate tables. Join them only after independently scoping both
    // queries to the authenticated Supabase user ID.
    const [hostingResult, domainOrderResult] = await Promise.all([
      env.DB.prepare(
        "SELECT reference, domain_id, purpose, amount_kobo, currency, status, paid_at, created_at, payment_origin FROM domain_payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 100"
      ).bind(user.id).all(),
      env.DB.prepare(
        "SELECT id, domain_name, paystack_reference, customer_amount_kobo, status, paid_at, created_at FROM domain_orders WHERE user_id = ? AND paystack_reference IS NOT NULL ORDER BY created_at DESC LIMIT 100"
      ).bind(user.id).all()
    ]);

    const hostingPayments = (hostingResult.results || []).map(payment => ({
      ...payment,
      amount_kobo: Number(payment.amount_kobo || 0),
      payment_origin: payment.payment_origin || "paystack",
      internal_credit: payment.payment_origin === "internal"
    }));
    const registrarPayments = (domainOrderResult.results || []).map(order => ({
      reference: order.paystack_reference,
      domain_id: order.id,
      domain_name: order.domain_name,
      purpose: "domain_registration",
      amount_kobo: Number(order.customer_amount_kobo || 0),
      // customer_amount_kobo is the amount charged to the member in NGN.
      currency: "NGN",
      payment_origin: "paystack",
      internal_credit: false,
      status: ["paid", "registered"].includes(order.status)
        ? "success"
        : order.status === "pending"
          ? "pending"
          : order.status === "refunded"
            ? "refunded"
            : "failed",
      paid_at: order.paid_at,
      created_at: order.created_at
    }));

    // Simulated transactions are isolated from real Paystack rows and are
    // exposed only to explicitly allow-listed accounts while PAYSTACK_MODE=test.
    let demoPayments = [];
    let demoMode = false;
    if ((env.PAYSTACK_MODE || "test").toLowerCase() === "test") {
      const demoAccount = await env.DB.prepare(
        "SELECT user_id FROM billing_demo_accounts WHERE user_id=? AND enabled=1"
      ).bind(user.id).first();
      if (demoAccount) {
        demoMode = true;
        const demoResult = await env.DB.prepare(
          "SELECT reference,purpose,domain_name,amount_kobo,currency,status,created_at,paid_at FROM billing_demo_payments WHERE user_id=? ORDER BY created_at DESC LIMIT 50"
        ).bind(user.id).all();
        demoPayments = (demoResult.results || []).map(payment => ({ ...payment, simulated: true }));
      }
    }

    const payments = [...hostingPayments, ...registrarPayments, ...demoPayments]
      .sort((a, b) => Date.parse(String(b.created_at || "").replace(" ", "T") + (String(b.created_at || "").includes("Z") ? "" : "Z")) -
        Date.parse(String(a.created_at || "").replace(" ", "T") + (String(a.created_at || "").includes("Z") ? "" : "Z")))
      .slice(0, 100);
    // Internal account credits complete a DEVPAGES setup workflow but are
    // not customer payments. Simulated test rows are also excluded from money
    // received. Only externally confirmed Paystack transactions count as paid.
    const customerPayments = payments.filter(payment => !payment.simulated && !payment.internal_credit);
    const realSuccessful = customerPayments.filter(payment => payment.status === "success");
    const realPending = customerPayments.filter(payment => payment.status === "pending");
    const failedOrOther = customerPayments.filter(payment => !["success", "pending"].includes(String(payment.status || "").toLowerCase()));
    const internalCredits = payments.filter(payment => payment.internal_credit);
    const totalPaidKobo = realSuccessful.reduce((total, payment) => total + Number(payment.amount_kobo || 0), 0);
    return json({
      payments,
      demo_mode: demoMode,
      summary: {
        total_records: payments.length,
        customer_transaction_count: customerPayments.length,
        total_paid_kobo: totalPaidKobo,
        successful_count: realSuccessful.length,
        pending_count: realPending.length,
        failed_count: failedOrOther.length,
        internal_count: internalCredits.length,
        demo_count: demoPayments.length,
        completed_count: realSuccessful.length + internalCredits.filter(payment => payment.status === "success").length
      }
    });
  } catch (error) {
    return json({ error: "Payment history could not be retrieved: " + String(error?.message || "database request failed").slice(0, 220) }, 500);
  }
}
