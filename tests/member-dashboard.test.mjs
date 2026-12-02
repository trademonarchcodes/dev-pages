import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const readModule = async path => {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  return import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
};

const AUTH_KEY = "sb-xkkczzhjffocfywjlukr-auth-token";

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
    read(key) { return values.get(key) ?? null; }
  };
}

test("member session helper returns a still-valid saved session without refreshing", async () => {
  const localStorage = createStorage({
    [AUTH_KEY]: JSON.stringify({
      access_token: "valid-access",
      refresh_token: "refresh",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: "member-1" }
    })
  });
  globalThis.window = { localStorage, sessionStorage: createStorage() };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("fetch should not be called"); };
  try {
    const { getStoredAccountSession } = await readModule("../account-session.js");
    const session = await getStoredAccountSession();
    assert.equal(session.access_token, "valid-access");
    assert.equal(session.user.id, "member-1");
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.window;
  }
});

test("member session helper refreshes an expired token and persists the rotated session", async () => {
  const oldSession = {
    access_token: "expired-access",
    refresh_token: "old-refresh",
    expires_at: Math.floor(Date.now() / 1000) - 10,
    user: { id: "member-2" }
  };
  const localStorage = createStorage({ [AUTH_KEY]: JSON.stringify(oldSession) });
  const sessionStorage = createStorage();
  globalThis.window = { localStorage, sessionStorage };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.match(String(url), /auth\/v1\/token\?grant_type=refresh_token$/);
    assert.equal(JSON.parse(options.body).refresh_token, "old-refresh");
    return new Response(JSON.stringify({
      access_token: "fresh-access",
      refresh_token: "fresh-refresh",
      expires_in: 3600,
      user: { id: "member-2" }
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const { getStoredAccountSession } = await readModule("../account-session.js");
    const session = await getStoredAccountSession();
    assert.equal(session.access_token, "fresh-access");
    assert.equal(JSON.parse(localStorage.read(AUTH_KEY)).refresh_token, "fresh-refresh");
    assert.equal(JSON.parse(sessionStorage.read(AUTH_KEY)).access_token, "fresh-access");
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.window;
  }
});

test("payment API excludes internal setup credits from customer money received", async () => {
  const { onRequestGet } = await readModule("../functions/api/billing/payments.js");
  const memberId = "member-auth-uuid";
  const queries = [];
  const internalPayment = {
    reference: "internal-setup",
    domain_id: "domain-1",
    purpose: "setup",
    amount_kobo: 1600000,
    currency: "NGN",
    status: "success",
    payment_origin: "internal",
    paid_at: "2026-12-02 08:00:00",
    created_at: "2026-12-02 08:00:00"
  };
  const paystackPayment = {
    reference: "paystack-setup",
    domain_id: "domain-2",
    purpose: "setup",
    amount_kobo: 1250000,
    currency: "NGN",
    status: "success",
    payment_origin: "paystack",
    paid_at: "2026-12-02 08:10:00",
    created_at: "2026-12-02 08:10:00"
  };
  const pendingPayment = {
    reference: "paystack-pending",
    domain_id: "domain-3",
    purpose: "setup",
    amount_kobo: 500000,
    currency: "NGN",
    status: "pending",
    payment_origin: "paystack",
    paid_at: null,
    created_at: "2026-12-02 08:20:00"
  };
  const failedPayment = {
    reference: "paystack-failed",
    domain_id: "domain-4",
    purpose: "setup",
    amount_kobo: 300000,
    currency: "NGN",
    status: "failed",
    payment_origin: "paystack",
    paid_at: null,
    created_at: "2026-12-02 08:30:00"
  };

  const db = {
    prepare(sql) {
      const query = { sql, params: [] };
      queries.push(query);
      return {
        bind(...params) {
          query.params = params;
          return {
            async all() {
              assert.deepEqual(params, [memberId], "every member data query must use the authenticated member ID");
              if (sql.includes("FROM domain_payments")) {
                return { results: [internalPayment, paystackPayment, pendingPayment, failedPayment] };
              }
              if (sql.includes("FROM domain_orders")) return { results: [] };
              throw new Error("Unexpected list query: " + sql);
            },
            async first() {
              assert.deepEqual(params, [memberId]);
              return null;
            }
          };
        }
      };
    }
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.match(String(url), /\/auth\/v1\/user$/);
    return new Response(JSON.stringify({ id: memberId, email: "member@example.test" }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };
  try {
    const request = new Request("https://devpagesdomain.pages.dev/api/billing/payments", {
      headers: { Origin: "https://devpagesdomain.pages.dev", Authorization: "Bearer member-jwt" }
    });
    const response = await onRequestGet({ request, env: { DB: db, PAYSTACK_MODE: "live" } });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.summary.total_paid_kobo, 1250000);
    assert.equal(payload.summary.successful_count, 1);
    assert.equal(payload.summary.pending_count, 1);
    assert.equal(payload.summary.failed_count, 1);
    assert.equal(payload.summary.internal_count, 1);
    assert.equal(payload.summary.total_records, 4);
    assert.equal(payload.payments.find(payment => payment.reference === "internal-setup").internal_credit, true);
    assert.ok(queries.every(query => query.params[0] === memberId));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
