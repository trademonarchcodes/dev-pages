(() => {
  "use strict";
  const form = document.getElementById("login-form");
  const message = document.getElementById("auth-message");
  const button = form?.querySelector('button[type="submit"]');
  const emailField = document.getElementById("email");
  const passwordField = document.getElementById("password");
  const projectUrl = "https://xkkczzhjffocfywjlukr.supabase.co";
  const publishableKey = "sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN";
  const storageKey = "sb-xkkczzhjffocfywjlukr-auth-token";
  function show(text, type = "error") {
    if (!message) return;
    message.textContent = text;
    message.className = "auth-message show " + type;
  }
  function busy(value) {
    if (!button) return;
    button.disabled = value;
    button.textContent = value ? "Signing in…" : "Sign in →";
  }
  function friendly(error) {
    const msg = String(error?.message || "");
    if (/invalid login credentials/i.test(msg)) return "Email or password is incorrect. Check your details and try again.";
    if (/email not confirmed/i.test(msg)) return "Please confirm your email using the link we sent before signing in.";
    if (/too many requests|rate limit/i.test(msg)) return "Too many attempts. Please wait a little and try again.";
    if (/failed to fetch|networkerror|load failed/i.test(msg)) return "Connection problem. Check your internet connection and try again.";
    return msg || "Sign-in failed. Please try again.";
  }
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = emailField.value.trim().toLowerCase();
    const password = passwordField.value;
    if (!email || !password) return show("Enter your email address and password.");
    busy(true);
    show("Connecting securely…", "success");
    try {
      const response = await fetch(projectUrl + "/auth/v1/token?grant_type=password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "apikey": publishableKey },
        body: JSON.stringify({ email, password })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.msg || result.message || result.error_description || result.error || "Sign-in failed.");
      if (!result.access_token || !result.refresh_token || !result.user) throw new Error("The authentication service returned an incomplete session. Please try again.");
      localStorage.setItem(storageKey, JSON.stringify({
        access_token: result.access_token,
        token_type: result.token_type || "bearer",
        expires_in: result.expires_in,
        expires_at: result.expires_at || Math.floor(Date.now() / 1000) + Number(result.expires_in || 3600),
        refresh_token: result.refresh_token,
        user: result.user
      }));
      const partnerResponse = await fetch("/api/partner", {
        headers: { Authorization: "Bearer " + result.access_token },
        cache: "no-store"
      });
      const partner = partnerResponse.ok ? await partnerResponse.json() : null;
      const profile = partner?.profile;
      const activePartner = profile?.status === "approved" && profile.agreement_signed_at &&
        (["paid", "waived"].includes(profile.fee_status) || Number(profile.admin_granted) === 1);
      location.replace(profile?.status === "approved"
        ? (activePartner ? "/partner-dashboard.html" : "/partner-apply.html")
        : "/account.html");
    } catch (error) {
      show(friendly(error));
      busy(false);
    }
  });
  window.__devpagesLoginReady = true;
})();