import { createClient } from "npm:@supabase/supabase-js@2.55.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, paystack-signature, x-paystack-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...cors, "Cache-Control": "no-store" } });
const hex = (bytes: Uint8Array) => Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
const hmac = async (secret: string, message: Uint8Array) => {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, message)));
};
const equal = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};
const sha256 = async (value: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const secretKey = Deno.env.get("PAYSTACK_SECRET_KEY") || "";
  const signingSecret = Deno.env.get("PAYSTACK_WEBHOOK_SECRET") || "";
  if (!supabaseUrl || !serviceKey || !secretKey) return reply({ error: "Webhook server configuration is incomplete." }, 503);

  const raw = await req.text();
  const signature = req.headers.get("paystack-signature") || "";
  const legacy = req.headers.get("x-paystack-signature") || "";
  let valid = false;

  if (signature && signingSecret) {
    const fields = signature.split(",").map((x) => x.trim());
    const timestamp = fields.find((x) => x.startsWith("t="))?.slice(2) || "";
    const seconds = Number(timestamp);
    if (Number.isFinite(seconds) && Math.abs(Date.now() / 1000 - seconds) <= 300) {
      const message = new TextEncoder().encode(timestamp + "." + raw);
      const expected = await hmac(signingSecret, message);
      const signatures = fields.filter((x) => x.startsWith("v1=")).map((x) => x.slice(3).split(":").pop() || "");
      valid = signatures.some((candidate) => equal(expected, candidate.toLowerCase()));
    }
  }
  // Backward compatibility while the Paystack dashboard is being migrated to signing secrets.
  if (!valid && legacy && secretKey) {
    const expected = await hmac(secretKey, new TextEncoder().encode(raw));
    valid = equal(expected, legacy.toLowerCase());
  }
  if (!valid) return reply({ error: "Invalid Paystack webhook signature." }, 401);

  let event: any;
  try { event = JSON.parse(raw); } catch { return reply({ error: "Invalid webhook JSON." }, 400); }
  const eventType = String(event.event || "");
  const data = event.data || {};
  const reference = String(data.reference || "");
  const refundReference = String(data.refund_reference || "");
  const transactionReference = String(data.transaction_reference || "");
  const eventKey = eventType + ":" + (eventType.startsWith("refund.")
    ? (refundReference || await sha256(raw))
    : (reference || await sha256(raw)));
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const privateDb = db.schema("private");

  const { error: insertError } = await privateDb.from("payment_webhook_events").insert({
    provider: "paystack", provider_event_key: eventKey, event_type: eventType,
    payload: { reference, amount: data.amount ?? null, currency: data.currency ?? null, status: data.status ?? null }
  });
  if (insertError) {
    const { data: existing } = await privateDb.from("payment_webhook_events")
      .select("id,processed_at").eq("provider","paystack").eq("provider_event_key",eventKey).maybeSingle();
    if (existing?.processed_at) return reply({ received: true, duplicate: true });
    if (!existing) return reply({ error: "Could not record webhook event." }, 500);
  }

  try {
    if (eventType === "charge.success" && reference) {
      const verifyResponse = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
        headers: { Authorization: "Bearer " + secretKey }
      });
      const verifiedPayload = await verifyResponse.json().catch(() => ({}));
      const verified = verifiedPayload.data || {};
      if (!verifyResponse.ok || verifiedPayload.status !== true || verified.status !== "success") {
        return reply({ error: "Paystack transaction verification failed." }, 409);
      }
      const { data: settlement, error } = await privateDb.rpc("process_paystack_success", {
        p_reference: reference, p_provider_transaction_id: Number(verified.id),
        p_amount_minor: Number(verified.amount), p_currency: String(verified.currency),
        p_fee_minor: Math.max(0, Math.min(Number(verified.fees || 0), Number(verified.amount) - 1))
      });
      if (error) return reply({ error: "Payment settlement failed: " + error.message }, 500);
      const { data: payment } = await privateDb.from("payments").select("id").eq("provider","paystack").eq("provider_reference",reference).maybeSingle();
      if (payment?.id) await privateDb.rpc("award_referral_payment",{p_payment_id:payment.id});
    } else if (eventType === "charge.failed" && reference) {
      const { data: payment } = await privateDb.from("payments").select("id,order_id,status").eq("provider","paystack").eq("provider_reference",reference).maybeSingle();
      if (payment && payment.status !== "succeeded") {
        await privateDb.from("payments").update({ status: "failed" }).eq("id",payment.id).neq("status","succeeded");
        await privateDb.from("orders").update({ status: "failed" }).eq("id",payment.order_id).neq("status","paid");
        const { data: sub } = await privateDb.from("hosting_subscriptions").select("id,current_period_end,status").eq("order_id",payment.order_id).maybeSingle();
        if (sub && sub.status !== "cancelled" && sub.status !== "suspended") {
          const now = new Date();
          if (!sub.current_period_end || new Date(sub.current_period_end).getTime() <= now.getTime()) {
            await privateDb.from("hosting_subscriptions").update({
              status: "grace_period", grace_started_at: now.toISOString(),
              grace_ends_at: new Date(now.getTime() + 7 * 86400000).toISOString(),
              failure_count: 1
            }).eq("id",sub.id);
          }
        }
      }
    } else if (eventType.startsWith("refund.")) {
      if(eventType === "refund.processed") {
        const {error}=await privateDb.rpc("process_paystack_refund",{
          p_refund_reference:refundReference||null,
          p_transaction_reference:transactionReference||String(data.transaction?.reference||"")||null,
          p_amount_minor:Number(data.amount||0)
        });
        if(error)return reply({error:"Refund ledger processing failed: "+error.message},500);
      } else {
        const status = eventType === "refund.failed" ? "failed" : "pending";
        if(refundReference){
          await privateDb.from("refunds").update({status}).eq("provider_reference",refundReference);
        }else if(transactionReference){
          const {data:payment}=await privateDb.from("payments").select("id").eq("provider","paystack").eq("provider_reference",transactionReference).maybeSingle();
          if(payment)await privateDb.from("refunds").update({status}).eq("payment_id",payment.id).eq("amount_minor",Number(data.amount||0)).eq("status","pending");
        }
      }
    }

    await privateDb.from("payment_webhook_events").update({ processed_at: new Date().toISOString() })
      .eq("provider","paystack").eq("provider_event_key",eventKey);
    return reply({ received: true });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "Webhook processing failed." }, 500);
  }
});
