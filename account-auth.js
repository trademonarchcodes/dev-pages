let createClient;
let activeSupabaseClient = null;
// Reveal the dashboard shell immediately. Account data is still loaded only
// after Supabase authentication, and protected API routes enforce access.
const dashboardShell = document.getElementById("private-dashboard");
if (dashboardShell) dashboardShell.hidden = false;

const $ = (id) => document.getElementById(id);

const AUTH_STORAGE_KEY = "sb-xkkczzhjffocfywjlukr-auth-token";
function readSavedAccountSession() {
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      const raw = storage.getItem(AUTH_STORAGE_KEY);
      if (!raw) continue;
      const saved = JSON.parse(raw);
      const session = saved && (saved.currentSession || saved);
      if (session?.access_token) return session;
    } catch (error) {
      console.warn("Could not read saved DEVPAGES session.", error);
    }
  }
  return null;
}
async function getAccountSession() {
  const withTimeout = (promise, message) => {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), 8000); })
    ]).finally(() => clearTimeout(timer));
  };
  const saved = readSavedAccountSession();
  const savedIsUsable = Boolean(saved?.access_token &&
    (!saved.expires_at || saved.expires_at * 1000 > Date.now() + 30000));
  // Use a valid persisted JWT immediately; the protected API verifies it on
  // every request. Only ask the SDK to refresh when the token is near expiry.
  if (savedIsUsable && (!saved.expires_at || saved.expires_at * 1000 > Date.now() + 60000)) {
    return { data: { session: saved }, error: null };
  }
  let result;
  try {
    result = await withTimeout(
      supabase.auth.getSession(),
      "Session check timed out. Please reload and sign in again."
    );
  } catch (error) {
    // A valid persisted session can still authenticate server-side APIs when
    // the browser SDK's storage lock or network lookup stalls.
    if (savedIsUsable) return { data: { session: saved }, error: null };
    throw error;
  }
  if (result.error) {
    if (savedIsUsable) return { data: { session: saved }, error: null };
    throw result.error;
  }
  const session = result.data?.session;
  if (!session && savedIsUsable) return { data: { session: saved }, error: null };
  if (session?.expires_at && session.expires_at * 1000 <= Date.now() + 60000) {
    try {
      const refreshed = await withTimeout(
        supabase.auth.refreshSession(),
        "Session refresh timed out. Please sign in again."
      );
      if (refreshed.error) throw refreshed.error;
      return refreshed;
    } catch (error) {
      if (savedIsUsable) return { data: { session: saved }, error: null };
      throw error;
    }
  }
  return result;
}

async function fetchAccountJson(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, cache: "no-store", signal: controller.signal });
    const raw = await response.text();
    let payload;
    try { payload = raw ? JSON.parse(raw) : {}; }
    catch { throw new Error("The server returned an unreadable response. Please refresh and try again."); }
    return { response, payload };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("This request timed out. Check your connection and tap Try again.");
    throw error;
  } finally { clearTimeout(timer); }
}


// Preserve personal partner invitations through signup and email confirmation.
const partnerInviteParam = new URLSearchParams(location.search).get("partner_invite");
if (partnerInviteParam) { try { sessionStorage.setItem("devpages_partner_invite", partnerInviteParam); } catch (error) { console.warn("Could not preserve partner invitation in this browser.", error); } }

const dashboard = $("private-dashboard");
const pageNames = { overview: "Overview", websites: "My websites", domains: "Domain Centre", profile: "Developer profile", billing: "Billing & payments", partner: "Partner programme" };
function setDashboardPage(page, updateUrl = true) {
  if (!pageNames[page]) page = "overview";
  dashboard?.classList.add("dashboard-ready");
  document.querySelectorAll("[data-dashboard-view]").forEach(view => {
    const active = view.dataset.dashboardView === page;
    view.classList.toggle("is-current", active);
    view.hidden = !active;
  });
  document.querySelectorAll("[data-dashboard-page]").forEach(button => {
    const active = button.dataset.dashboardPage === page;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  const title = $("workspace-page-title");
  if (title) title.textContent = pageNames[page];
  if (updateUrl && location.hash !== "#" + page) history.replaceState(null, "", "#" + page);
  dashboard?.classList.remove("menu-open");
  $("workspace-menu-toggle")?.setAttribute("aria-expanded", "false");
  $("workspace-menu-toggle")?.setAttribute("aria-label", "Open dashboard navigation");
}
// Navigation and sign-out are handled by the independent classic account-controls.js script.
setDashboardPage(location.hash.slice(1), false);

function loadSupabaseScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else if (window.supabase?.createClient) resolve();
      else reject(new Error("Supabase browser library did not initialise."));
    };
    const timeout = setTimeout(() => {
      script.remove();
      finish(new Error("Timed out loading the Supabase browser library."));
    }, 10000);
    script.src = src;
    script.async = true;
    script.onload = () => finish();
    script.onerror = () => finish(new Error("Could not load Supabase browser library."));
    document.head.appendChild(script);
  });
}
// Load Supabase JS only when an auth/storage feature actually needs it.
// The member dashboard can authenticate its data requests immediately with the
// already-persisted JWT; a slow third-party CDN must not block the whole page.
let supabaseSdkPromise = null;
async function ensureSupabaseClient() {
  if (activeSupabaseClient) return activeSupabaseClient;
  if (!supabaseSdkPromise) {
    supabaseSdkPromise = (async () => {
      try {
        await loadSupabaseScript("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.102.0/dist/umd/supabase.js");
      } catch (primaryLoadError) {
        await loadSupabaseScript("https://unpkg.com/@supabase/supabase-js@2.102.0/dist/umd/supabase.js");
      }
      createClient = window.supabase.createClient;
      activeSupabaseClient = createClient(
        "https://xkkczzhjffocfywjlukr.supabase.co",
        "sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN",
        { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }
      );
      return activeSupabaseClient;
    })().catch(error => {
      supabaseSdkPromise = null;
      throw error;
    });
  }
  return supabaseSdkPromise;
}

function lazySupabaseQuery(table) {
  const operations = [];
  let proxy;
  const run = async () => {
    const client = await ensureSupabaseClient();
    let query = client.from(table);
    for (const [method, args] of operations) query = query[method](...args);
    return query;
  };
  proxy = new Proxy(function () {}, {
    get(_target, property) {
      if (property === "then") return (resolve, reject) => run().then(resolve, reject);
      if (property === "catch") return reject => run().catch(reject);
      if (property === "finally") return callback => run().finally(callback);
      return (...args) => { operations.push([property, args]); return proxy; };
    }
  });
  return proxy;
}

const supabase = {
  auth: new Proxy({}, {
    get(_target, method) {
      return async (...args) => {
        // Fast path: the member dashboard only needs the saved session to call
        // its authenticated Pages Functions. Avoid any CDN dependency here.
        if (method === "getSession") {
          const saved = readSavedAccountSession();
          const usable = Boolean(saved?.access_token &&
            (!saved.expires_at || saved.expires_at * 1000 > Date.now() + 30000));
          if (usable && (!saved.expires_at || saved.expires_at * 1000 > Date.now() + 60000)) {
            return { data: { session: saved }, error: null };
          }
        }
        if (method === "getUser") {
          const saved = readSavedAccountSession();
          if (saved?.user && saved.access_token &&
              (!saved.expires_at || saved.expires_at * 1000 > Date.now() + 30000)) {
            return { data: { user: saved.user }, error: null };
          }
        }
        const client = await ensureSupabaseClient();
        return client.auth[method](...args);
      };
    }
  }),
  from(table) { return lazySupabaseQuery(table); },
  storage: {
    from(bucket) {
      return {
        upload: async (...args) => (await ensureSupabaseClient()).storage.from(bucket).upload(...args),
        remove: async (...args) => (await ensureSupabaseClient()).storage.from(bucket).remove(...args),
        getPublicUrl: (...args) => {
          if (!activeSupabaseClient) throw new Error("Avatar storage is not ready yet. Please try again.");
          return activeSupabaseClient.storage.from(bucket).getPublicUrl(...args);
        }
      };
    }
  }
};


const message = $("auth-message");
function showMessage(text, type = "success") {
  if (!message) return;
  message.textContent = text;
  message.className = `auth-message show ${type}`;
}
function setBusy(button, busy, label) {
  if (!button) return;
  button.disabled = busy;
  if (!button.dataset.original) button.dataset.original = button.textContent;
  button.textContent = busy ? label : button.dataset.original;
}
function friendlyError(error) {
  const text = String(error?.message || "Something went wrong.");
  if (/invalid login credentials/i.test(text)) return "Email or password is incorrect. Check your details and try again.";
  if (/email not confirmed/i.test(text)) return "Please confirm your email using the link we sent before signing in.";
  if (/password should be at least/i.test(text)) return "Choose a stronger password with at least 8 characters.";
  if (/rate limit|too many requests/i.test(text)) return "Too many attempts. Please wait a little and try again.";
  if (/fetch|network/i.test(text)) return "Connection problem. Check your internet connection and try again.";
  return text;
}

const signupForm = $("signup-form");
if (signupForm) {
  const nameInput = $("full-name");
  const emailInput = $("email");
  const passwordInput = $("password");
  const confirmInput = $("confirm-password");
  const submitButton = signupForm.querySelector("button[type=submit]");
  const passwordRules = {
    length: (value) => value.length >= 8,
    upper: (value) => /[A-Z]/.test(value),
    lower: (value) => /[a-z]/.test(value),
    number: (value) => /[0-9]/.test(value),
    special: (value) => /[^A-Za-z0-9]/.test(value)
  };

  function setFieldError(input, errorId, text) {
    const error = $(errorId);
    if (error) error.textContent = text;
    if (input) {
      input.classList.toggle("input-invalid", Boolean(text));
      input.setAttribute("aria-invalid", text ? "true" : "false");
    }
  }

  function checkPasswordRules() {
    const value = passwordInput.value;
    let valid = true;
    for (const [rule, test] of Object.entries(passwordRules)) {
      const passed = test(value);
      const item = signupForm.querySelector('[data-rule="' + rule + '"]');
      if (item) {
        item.classList.toggle("passed", passed);
        const icon = item.querySelector(".rule-icon");
        if (icon) icon.textContent = passed ? "✓" : "○";
      }
      if (!passed) valid = false;
    }
    setFieldError(passwordInput, "password-error", value && !valid ? "Your password does not meet all the requirements above." : "");
    return valid;
  }

  function checkConfirmPassword() {
    const value = confirmInput.value;
    const matches = value.length > 0 && value === passwordInput.value;
    const hint = $("confirm-hint");
    if (hint) hint.textContent = matches ? "Passwords match ✓" : "Re-enter the same password to confirm it.";
    if (hint) hint.classList.toggle("hint-passed", matches);
    setFieldError(confirmInput, "confirm-error", value && !matches ? "Passwords do not match. Please check again." : "");
    return matches;
  }

  function validateSignup() {
    const nameValid = nameInput.value.trim().length >= 2;
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.value.trim());
    setFieldError(nameInput, "name-error", nameValid ? "" : "Please enter a developer name (at least 2 characters).");
    setFieldError(emailInput, "email-error", emailValid ? "" : "Please enter a valid email address.");
    const passwordValid = checkPasswordRules();
    const confirmValid = checkConfirmPassword();
    const legalAccepted = $("legal-consent")?.checked === true;
    const legalError = $("legal-error");
    if (legalError) legalError.textContent = legalAccepted ? "" : "Please accept the Terms & Conditions and Privacy Policy to create your account.";
    return nameValid && emailValid && passwordValid && confirmValid && legalAccepted;
  }

  passwordInput.addEventListener("input", () => {
    checkPasswordRules();
    if (confirmInput.value) checkConfirmPassword();
  });
  confirmInput.addEventListener("input", checkConfirmPassword);
  nameInput.addEventListener("blur", () => {
    if (nameInput.value.trim()) setFieldError(nameInput, "name-error", nameInput.value.trim().length >= 2 ? "" : "Please enter your full name.");
  });
  emailInput.addEventListener("blur", () => {
    if (emailInput.value.trim()) setFieldError(emailInput, "email-error", /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.value.trim()) ? "" : "Please enter a valid email address.");
  });

  document.querySelectorAll("[data-toggle-password]").forEach((toggle) => {
    toggle.addEventListener("click", () => {
      const target = $(toggle.dataset.togglePassword);
      const show = target.type === "password";
      target.type = show ? "text" : "password";
      toggle.classList.toggle("is-visible", show);
      toggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
      toggle.setAttribute("aria-pressed", String(show));
    });
  });

  signupForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const partnerInvite = new URLSearchParams(location.search).get("partner_invite");
    if (partnerInvite) sessionStorage.setItem("devpages_partner_invite", partnerInvite);
    if (!validateSignup()) {
      showMessage("Please correct the highlighted fields before creating your account.", "error");
      return;
    }
    const name = nameInput.value.trim().replace(/\s+/g, " ");
    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;
    setBusy(submitButton, true, "Creating account…");
    try {
      const { data, error } = await supabase.auth.signUp({
        email, password,
        options: {
          emailRedirectTo: location.origin + "/login.html?verified=1",
          data: { full_name: name, legal_consent: { terms_version: "2026-11-27", privacy_policy_version: "2026-11-27" } }
        }
      });
      if (error) throw error;
      if (data.session) {
        showMessage("Your DEVPAGES account is ready. Opening your dashboard…");
        location.replace(sessionStorage.getItem("devpages_partner_invite") ? "/partner-apply.html?partner_invite=" + encodeURIComponent(sessionStorage.getItem("devpages_partner_invite")) : "/account.html");
      } else {
        showMessage("Your account was created, but email confirmation is still enabled in Supabase. Ask the DEVPAGES administrator to turn off Confirm email, then try again.", "error");
        signupForm.reset();
        signupForm.querySelectorAll(".password-rules li").forEach((item) => {
          item.classList.remove("passed");
          const icon = item.querySelector(".rule-icon");
          if (icon) icon.textContent = "○";
        });
        $("confirm-hint").textContent = "Re-enter the same password to confirm it.";
        $("confirm-hint").classList.remove("hint-passed");
        document.querySelectorAll(".password-toggle").forEach((toggle) => {
          toggle.classList.remove("is-visible");
          toggle.setAttribute("aria-pressed", "false");
          toggle.setAttribute("aria-label", "Show password");
        });
      }
    } catch (error) {
      showMessage(friendlyError(error), "error");
    } finally {
      setBusy(submitButton, false);
    }
  });
}
const loginForm = $("login-form");
if (loginForm) {
  if (new URLSearchParams(location.search).has("verified")) {
    showMessage("Email confirmed. You can now sign in to DEVPAGES.");
  }
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = loginForm.querySelector("button[type=submit]");
    const email = $("email").value.trim().toLowerCase();
    const password = $("password").value;
    setBusy(button, true, "Signing in…");
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      const response = await fetch("/api/partner", { headers: { Authorization: "Bearer " + data.session.access_token }, cache: "no-store" });
      const partner = response.ok ? await response.json() : null;
      const activePartner = partner?.profile?.status === "approved" && partner.profile.agreement_signed_at && (["paid","waived"].includes(partner.profile.fee_status) || Number(partner.profile.admin_granted) === 1);
      location.replace(partner?.profile?.status === "approved" ? (activePartner ? "/partner-dashboard.html" : "/partner-apply.html") : "/account.html");
    } catch (error) {
      showMessage(friendlyError(error), "error");
    } finally {
      setBusy(button, false);
    }
  });
  window.__devpagesLoginReady = true;
}

const resetForm = $("reset-form");
if (resetForm) {
  const params = new URLSearchParams(location.hash.slice(1));
  const recoveryMode = params.get("type") === "recovery";
  const emailField = $("reset-email-field");
  const passwordField = $("new-password-field");
  const submit = $("reset-submit");
  if (recoveryMode) {
    emailField.hidden = true;
    $("email").required = false;
    passwordField.hidden = false;
    $("new-password").required = true;
    $("reset-copy").textContent = "Choose a new password for your DEVPAGES account.";
    submit.textContent = "Save new password →";
  }
  resetForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setBusy(submit, true, recoveryMode ? "Saving password…" : "Sending email…");
    try {
      if (recoveryMode) {
        const { error } = await supabase.auth.updateUser({ password: $("new-password").value });
        if (error) throw error;
        showMessage("Password updated. You can now sign in with your new password.");
        resetForm.reset();
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail($("email").value.trim().toLowerCase(), {
          redirectTo: `${location.origin}/reset-password.html`
        });
        if (error) throw error;
        showMessage("If an account exists for that email, a password reset link has been sent. Check your inbox.");
        resetForm.reset();
      }
    } catch (error) {
      showMessage(friendlyError(error), "error");
    } finally {
      setBusy(submit, false);
    }
  });
}

if ($("account-name")) {
  try {
    // Read the persisted browser session first so the account UI never waits
    // for a network round-trip to Supabase Auth just to display basic details.
    const sessionResult = await getAccountSession();

    const session = sessionResult.data?.session;
    const user = session?.user;
    if (sessionResult.error) throw sessionResult.error;
    if (!user || !session?.access_token) {
      const invite = new URLSearchParams(location.search).get("partner_invite");
      location.replace(invite ? "/login.html?partner_invite=" + encodeURIComponent(invite) : "/login.html");
    } else {
      // These values are for display only. All private data and actions remain
      // protected by server-side token validation and Supabase RLS policies.
      const dashboard = $("private-dashboard");
      if (dashboard) dashboard.hidden = false;
      $("account-name").textContent = user.user_metadata?.full_name || user.email?.split("@")[0] || "there";
      $("account-email").textContent = user.email || "Email unavailable";
      $("account-status").textContent = user.email_confirmed_at ? "Email verified" : "Email confirmation pending";

      // Optional partner lookup must never block the normal account dashboard.
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        let partnerData = null;
        try {
          const partnerResponse = await fetch("/api/partner", {
            headers: { Authorization: "Bearer " + session.access_token },
            cache: "no-store",
            signal: controller.signal
          });
          if (partnerResponse.ok) partnerData = await partnerResponse.json();
        } finally {
          clearTimeout(timeout);
        }
        const activePartner = partnerData?.profile?.status === "approved" &&
          partnerData.profile.agreement_signed_at &&
          (["paid", "waived"].includes(partnerData.profile.fee_status) || Number(partnerData.profile.admin_granted) === 1);
        if (partnerData?.profile?.status === "approved") {
          location.replace(activePartner ? "/partner-dashboard.html" : "/partner-apply.html");
          return;
        }
      } catch (partnerError) {
        console.warn("Partner status check unavailable; continuing to account dashboard.", partnerError);
      }

      // Secondary account panels load independently; none can keep the
      // account identity or navigation in a permanent loading state.
      void loadDeveloperProfile(user);
      void Promise.allSettled([loadBillingStatus(user), loadPaymentHistory(user), loadMemberDomainOrders(user)]);
    }
  } catch (accountError) {
    console.error("DEVPAGES account initialisation failed:", accountError);
    const status = $("account-status");
    if (status) status.textContent = "Session could not be loaded";
    showMessage("Your saved sign-in session could not be read. Please sign in again. Your account and registration details have not been changed.", "error");
  }
}

async function loadDeveloperProfile(user) {
  const form = $("developer-profile-form");
  if (!form) return;
  const note = $("developer-profile-message");
  const profileLink = $("developer-profile-link");
  if (note) {
    note.textContent = "";
    note.style.color = "#9db9e8";
  }
  try {
    // Fetch the profile through Supabase REST with the persisted access token.
    // This avoids a Supabase-js query hanging indefinitely on a stalled client request.
    const { data: sessionData } = await getAccountSession();
    const session = sessionData?.session;
    if (!session?.access_token) throw new Error("Your sign-in session is unavailable. Please sign in again.");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let profileRows;
    try {
      const response = await fetch("/api/developer-profile", {
        headers: {
          Authorization: "Bearer " + session.access_token,
          Accept: "application/json"
        },
        cache: "no-store",
        signal: controller.signal
      });
      const responseText = await response.text();
      const payload = responseText ? JSON.parse(responseText) : {};
      if (!response.ok) throw new Error(payload.error || "Developer profile request failed (HTTP " + response.status + ").");
      profileRows = payload.profile ? [payload.profile] : [];
    } finally {
      clearTimeout(timeout);
    }
    const profile = Array.isArray(profileRows) ? profileRows[0] : null;
    if (!profile) throw new Error("No developer profile exists for this account yet. Please contact DEVPAGES support so it can be created safely.");
    $("developer-profile-retry")?.remove();

    $("developer-display-name").value = profile.display_name || "";
    $("developer-bio").value = profile.bio || "";
    $("developer-website").value = profile.website_url || "";
    $("developer-show-credit").checked = profile.show_credit !== false;
    const avatarPreview = $("developer-avatar-preview");
    const avatarPlaceholder = $("developer-avatar-placeholder");
    const avatarFile = $("developer-avatar-file");
    if (profile.avatar_url) {
      avatarPreview.src = profile.avatar_url;
      avatarPreview.hidden = false;
      avatarPlaceholder.hidden = true;
    }
    avatarFile?.addEventListener("change", () => {
      const file = avatarFile.files?.[0];
      if (!file) return;
      if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
        avatarFile.value = "";
        note.textContent = "Choose a JPG, PNG or WebP image no larger than 2 MB.";
        note.style.color = "#ff8b94";
        return;
      }
      avatarPreview.src = URL.createObjectURL(file);
      avatarPreview.hidden = false;
      avatarPlaceholder.hidden = true;
      note.textContent = "Image selected. Save your profile to upload it.";
      note.style.color = "#9db9e8";
    });
    const profileUrl = location.origin + "/developer.html?u=" + encodeURIComponent(profile.slug);
    const link = $("developer-profile-link");
    if (link) {
      link.href = profileUrl;
      link.textContent = profileUrl;
    }
    const copyProfileLink = $("copy-developer-profile-link");
    if (copyProfileLink && !copyProfileLink.dataset.bound) {
      copyProfileLink.dataset.bound = "1";
      copyProfileLink.addEventListener("click", async () => {
        const originalLabel = "▢ Copy link";
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(profileUrl);
          } else {
            const field = document.createElement("textarea");
            field.value = profileUrl;
            field.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
            document.body.append(field);
            field.select();
            const copied = document.execCommand("copy");
            field.remove();
            if (!copied) throw new Error("Clipboard unavailable");
          }
          copyProfileLink.textContent = "✓ Copied";
          copyProfileLink.classList.add("is-copied");
          window.setTimeout(() => {
            copyProfileLink.textContent = originalLabel;
            copyProfileLink.classList.remove("is-copied");
          }, 1800);
        } catch {
          copyProfileLink.textContent = "Copy unavailable";
          window.setTimeout(() => { copyProfileLink.textContent = originalLabel; }, 2200);
        }
      });
    }
    if (!form.dataset.bound) {
      form.dataset.bound = "1";
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = form.querySelector("button[type=submit]");
        const displayName = $("developer-display-name").value.trim().replace(/\s+/g," ");
        const bio = $("developer-bio").value.trim();
        let website = $("developer-website").value.trim();
        if (website && !/^https?:\/\//i.test(website)) website = "https://" + website;
        if (website && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(website)) {
          note.textContent = "Enter a valid portfolio URL.";
          note.style.color = "#ff8b94";
          return;
        }
        if (displayName.length < 2) {
          note.textContent = "Developer name must contain at least 2 characters.";
          note.style.color = "#ff8b94";
          return;
        }
        setBusy(button, true, "Saving profile…");
        try {
          const { data: currentSessionData } = await getAccountSession();
          const accessToken = currentSessionData?.session?.access_token;
          if (!accessToken) throw new Error("Your session has expired. Please sign in again.");
          const supabaseBase = "https://xkkczzhjffocfywjlukr.supabase.co";
          const publishableKey = "sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN";
          const authHeaders = { apikey: publishableKey, Authorization: "Bearer " + accessToken };
          let avatarUrl = profile.avatar_url || null;
          let uploadedAvatarPath = null;
          let previousAvatarPath = null;
          const avatarFile = $("developer-avatar-file")?.files?.[0];
          if (avatarFile) {
            const extension = avatarFile.type === "image/png" ? "png" : avatarFile.type === "image/webp" ? "webp" : "jpg";
            uploadedAvatarPath = user.id + "/avatar." + extension;
            if (profile.avatar_url) {
              try {
                const previousUrl = new URL(profile.avatar_url);
                const marker = "/object/public/developer-avatars/";
                const markerIndex = previousUrl.pathname.indexOf(marker);
                if (markerIndex >= 0) previousAvatarPath = decodeURIComponent(previousUrl.pathname.slice(markerIndex + marker.length));
              } catch {}
            }
            const objectPath = uploadedAvatarPath.split("/").map(encodeURIComponent).join("/");
            const uploadResponse = await fetch(supabaseBase + "/storage/v1/object/developer-avatars/" + objectPath, {
              method: "POST",
              headers: { ...authHeaders, "Content-Type": avatarFile.type, "x-upsert": "true", "Cache-Control": "max-age=3600" },
              body: avatarFile
            });
            if (!uploadResponse.ok) {
              const detail = await uploadResponse.text().catch(() => "");
              throw new Error("Profile image upload failed. " + detail.slice(0, 180));
            }
            avatarUrl = supabaseBase + "/storage/v1/object/public/developer-avatars/" + objectPath;
          }
          const saveResponse = await fetch("/api/developer-profile", {
            method: "POST",
            headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
              display_name: displayName, bio, website_url: website || null,
              show_credit: $("developer-show-credit").checked,
              avatar_url: avatarUrl
            })
          });
          if (!saveResponse.ok) {
            if (uploadedAvatarPath) {
              const cleanupPath = uploadedAvatarPath.split("/").map(encodeURIComponent).join("/");
              await fetch(supabaseBase + "/storage/v1/object/developer-avatars/" + cleanupPath, { method: "DELETE", headers: authHeaders }).catch(() => {});
            }
            const detail = await saveResponse.text().catch(() => "");
            throw new Error("Developer profile could not be saved. " + detail.slice(0, 180));
          }
          if (uploadedAvatarPath && previousAvatarPath && previousAvatarPath !== uploadedAvatarPath) {
            await fetch(supabaseBase + "/storage/v1/object/developer-avatars", {
              method: "DELETE",
              headers: { ...authHeaders, "Content-Type": "application/json" },
              body: JSON.stringify({ prefixes: [previousAvatarPath] })
            }).catch(error => console.warn("Old avatar cleanup failed:", error));
          }
          await fetch(supabaseBase + "/auth/v1/user", {
            method: "PUT",
            headers: { ...authHeaders, "Content-Type": "application/json" },
            body: JSON.stringify({ data: { preferred_developer_name: displayName, full_name: displayName } })
          }).catch(error => console.warn("Developer name metadata update failed:", error));
          $("account-name").textContent = displayName;
          if (avatarFile) {
            profile.avatar_url = avatarUrl;
            $("developer-avatar-file").value = "";
            avatarPreview.src = avatarUrl;
          }
          note.textContent = "Developer profile saved.";
          note.style.color = "#63d7a3";
          showMessage("Your developer identity has been updated.");
        } catch (saveError) {
          note.textContent = saveError.message || "Could not save your profile.";
          note.style.color = "#ff8b94";
        } finally {
          setBusy(button, false);
        }
      });
    }
  } catch (error) {
    const message = error?.name === "AbortError"
      ? "Developer profile request timed out. Check your connection and tap Developer profile again."
      : (error.message || "Developer profile could not be loaded.");
    if (profileLink) {
      profileLink.textContent = "Profile unavailable · " + message;
      profileLink.removeAttribute("href");
    }
    if (note) { note.textContent = message; note.style.color = "#ff8b94"; }
    let retry = $("developer-profile-retry");
    if (!retry && note) {
      retry = document.createElement("button");
      retry.id = "developer-profile-retry";
      retry.type = "button";
      retry.className = "auth-submit";
      retry.style.marginTop = "12px";
      note.insertAdjacentElement("afterend", retry);
    }
    if (retry) {
      retry.disabled = false;
      retry.textContent = "Retry loading profile ↻";
      retry.onclick = async () => {
        retry.disabled = true;
        retry.textContent = "Loading profile…";
        await loadDeveloperProfile(user);
        if (retry.isConnected) {
          retry.disabled = false;
          retry.textContent = "Retry loading profile ↻";
        }
      };
    }
    console.error("DEVPAGES developer profile load failed:", error);
  }
}

async function loadBillingStatus(user) {
  const summary = $("billing-summary");
  const list = $("domain-list");
  const paymentsSection = $("payments-section");
  if (!summary || !list) return;
  try {
    const { data: sessionData } = await getAccountSession();
    const token = sessionData.session?.access_token;
    if (!token) throw new Error("Your session has expired. Please sign in again.");
    const { response, payload } = await fetchAccountJson("/api/billing/status", {
      headers: { Authorization: "Bearer " + token, "Cache-Control": "no-store" }
    }, 15000);
    if (!response.ok) throw new Error(payload.error || "Billing details unavailable.");
    // Render member-owned records immediately. The Cloudflare health probe is
    // supplemental and must never hold the overview, website list or billing
    // cards behind a slow hosting API request.
    let hostingHealth = {
      connected: Boolean(payload.account?.hosting_connected),
      message: payload.account?.hosting_connected
        ? "Managed hosting account is available; checking live connection…"
        : "Managed hosting is not currently available. Your saved account records remain accessible."
    };
    const hostingHealthPromise = fetchAccountJson("/api/hosting/status", {
      headers: { Authorization: "Bearer " + token, "Cache-Control": "no-store" }
    }, 7000).then(({ response, payload: healthPayload }) => {
      if (response.status === 401) throw new Error("Your session has expired. Please sign in again.");
      return response.ok && healthPayload.hosting ? healthPayload.hosting : {
        connected: false, message: healthPayload.error || "Live hosting connection could not be verified."
      };
    }).catch(error => ({
      connected: false,
      message: error?.message || "Live hosting connection could not be verified."
    }));
    const money = (value) => "₦" + Number(value).toLocaleString("en-NG");
    const domainForm = $("domain-create-form");
    const connectButton = $("cloudflare-connect-button");
    const hostingReady = Boolean(hostingHealth.connected);
    const hostingDiagnostic = hostingHealth.message;
    const setupScreen = $("hosting-setup-screen");
    const retryHosting = $("retry-hosting-check");
    const connectionStatus = $("hosting-connection-status");
    const overviewGrid = $("account-overview-grid");
    const welcome = document.querySelector(".dash-welcome");
    const header = document.querySelector(".dash-header");
    const dashNote = document.querySelector(".dash-note");
    const authMessage = $("auth-message");
    if (setupScreen) setupScreen.hidden = hostingReady;
    if (connectionStatus) connectionStatus.textContent = hostingDiagnostic;
    if (retryHosting && !retryHosting.dataset.bound) {
      retryHosting.dataset.bound = "1";
      retryHosting.addEventListener("click", async () => {
        retryHosting.disabled = true;
        retryHosting.textContent = "Checking…";
        await loadBillingStatus(user);
        if (retryHosting.isConnected) {
          retryHosting.disabled = false;
          retryHosting.textContent = "Check connection again ↻";
        }
      });
    }
    if (overviewGrid) overviewGrid.hidden = false;
    if (welcome) welcome.hidden = false;
    if (dashNote) dashNote.hidden = false;
    if (authMessage) authMessage.hidden = false;
    const hasWebsiteHistory = Array.isArray(payload.domains) && payload.domains.length > 0;
    const memberDomains = Array.isArray(payload.domains) ? payload.domains : [];
    const liveMemberDomains = memberDomains.filter(domain => !domain.deleted_at);
    const activeMemberDomains = liveMemberDomains.filter(domain => domain.status === "active");
    if ($("member-website-count")) $("member-website-count").textContent = String(liveMemberDomains.length);
    if ($("member-website-caption")) $("member-website-caption").textContent = liveMemberDomains.length
      ? activeMemberDomains.length + " active · " + liveMemberDomains.length + " total"
      : "No website records yet";
    if ($("member-active-website-count")) $("member-active-website-count").textContent = String(activeMemberDomains.length);
    if ($("member-custom-domain-count")) $("member-custom-domain-count").textContent = String(payload.domain_order_summary?.total_count ?? 0);
    if ($("member-custom-domain-caption")) $("member-custom-domain-caption").textContent = Number(payload.domain_order_summary?.registered_count || 0) + " registered";
    const websitesEmpty = $("websites-empty-state");
    if (websitesEmpty) {
      // Hosting health controls live management actions, not access to a
      // customer's saved website history. Never hide historical records just
      // because the Cloudflare connection is temporarily unavailable.
      // Keep a useful empty state for a new member even when hosting is ready.
      websitesEmpty.hidden = hasWebsiteHistory;
      const copy = websitesEmpty.querySelector("p");
      if (copy) copy.textContent = hostingReady
        ? "No websites yet. Create your first DEVPAGES hosting address using the form above; your website will appear here once created."
        : "No website records are available yet. Live hosting actions are waiting for the Cloudflare connection.";
      let retry = websitesEmpty.querySelector("[data-retry-hosting]");
      if (!hostingReady && !retry) {
        retry = document.createElement("button");
        retry.type = "button";
        retry.dataset.retryHosting = "1";
        retry.className = "auth-submit";
        retry.textContent = "Check hosting connection ↻";
        retry.style.marginTop = "14px";
        retry.addEventListener("click", () => loadBillingStatus(user));
        websitesEmpty.append(retry);
      } else if (hostingReady && retry) retry.remove();
    }
    const projectsCard = $("projects-card");
    if (projectsCard) projectsCard.hidden = !hostingReady;
    const domainsSection = $("domains-section");
    if (domainsSection) domainsSection.hidden = !(hostingReady || hasWebsiteHistory);
    if (paymentsSection) paymentsSection.hidden = false;
    if (domainForm) {
      for (const control of domainForm.elements) control.disabled = !hostingReady;
      domainForm.style.opacity = hostingReady ? "1" : ".45";
    }
    const cloudflareStatus = $("cloudflare-status");
    if (cloudflareStatus) cloudflareStatus.textContent = hostingDiagnostic;
    const projectStatus = $("project-status");
    if (projectStatus) projectStatus.textContent = hostingReady ? "Hosting access enabled" : "Hosting access waiting for platform connection";
    summary.textContent = !hostingReady
      ? hostingDiagnostic
      : payload.account.promo_eligible && payload.promotion.active
        ? "Launch promotion active until 16 January 2027. Each eligible domain has its own countdown."
        : "Per domain: " + money(payload.pricing.setup_ngn) + " setup + " + money(payload.pricing.renewal_ngn) + " every 30 days.";
    const cloudMenu = $("member-cloud-menu");
    const cloudOptions = $("member-cloud-options");
    let selectedCloud = cloudMenu?.dataset.selected || "all";
    const cloudTrigger = cloudMenu?.querySelector("summary");
    const applyCloudFilter = (selected, label) => {
      selectedCloud = selected;
      if (cloudTrigger) cloudTrigger.innerHTML = "";
      if (cloudTrigger) {
        cloudTrigger.textContent = label + "  ⌄";
      }
      if (cloudMenu) cloudMenu.dataset.selected = selected;
      list.querySelectorAll("[data-cloud-account]").forEach(card => {
        card.hidden = selected !== "all" && card.dataset.cloudAccount !== selected;
      });
      if (cloudMenu) cloudMenu.open = false;
    };
    if (cloudOptions) {
      cloudOptions.replaceChildren();
      const addCloudOption = (value, label, countText = "") => {
        const option = document.createElement("button");
        option.type = "button";
        option.textContent = label + countText;
        option.style.cssText = "width:100%;text-align:left;padding:12px 14px;border:0;border-radius:9px;background:transparent;color:#edf3ff;font:500 14px 'Space Grotesk',sans-serif;cursor:pointer;transition:background .18s";
        option.addEventListener("mouseenter",()=>option.style.background="#1b3150");
        option.addEventListener("mouseleave",()=>option.style.background="transparent");
        option.addEventListener("click", () => applyCloudFilter(value, label));
        cloudOptions.append(option);
      };
      addCloudOption("all", "All DevClouds");
      for (const account of (payload.hosting_accounts || [])) {
        addCloudOption(account.account_id, account.label, " · " + account.websites + " website(s)");
      }
      applyCloudFilter(selectedCloud, selectedCloud === "all" ? "All DevClouds" : (payload.hosting_accounts || []).find(a => a.account_id === selectedCloud)?.label || "selected DevCloud");
    }
    list.replaceChildren();
    if (!payload.domains.length) {
      const empty = document.createElement("p"); empty.textContent = "No domains yet. Add your first domain above."; list.append(empty);
    }
    for (const domain of payload.domains) {
      const card = document.createElement("article"); card.className = "dash-card";
      card.dataset.domainId = domain.id || "";
      card.dataset.domainStatus = domain.status || "";
      card.dataset.domainDeleted = domain.deleted_at ? "1" : "0";
      card.dataset.cloudAccount = domain.cloudflare_account_id || "";
      const heading = document.createElement("h3"); heading.textContent = domain.hostname;
      const cloudName = (payload.hosting_accounts || []).find(a => a.account_id === domain.cloudflare_account_id)?.label || "Assigned DevCloud";
      const cloudLine = document.createElement("p"); cloudLine.textContent = "Hosted on: " + cloudName;
      const status = document.createElement("p"); status.textContent = "Status: " + domain.status.replaceAll("_", " ");
      const countdown = document.createElement("button");
      countdown.type = "button";
      countdown.disabled = true;
      countdown.setAttribute("aria-live","polite");
      countdown.style.cssText = "display:block;width:100%;margin:13px 0 8px;padding:13px 12px;border:1px solid #3b506b;border-radius:12px;background:#263447;color:#fff;font:700 14px 'Space Grotesk',sans-serif;text-align:center;letter-spacing:.2px;box-shadow:inset 0 1px 0 #ffffff12;opacity:1;cursor:default";
      card.append(heading,cloudLine,status);

      // Keep deleted projects visible as account history, but never offer
      // live-site actions for a project that has already been removed.
      if (domain.deleted_at) {
        status.textContent = "Status: Deleted";
        status.style.color = "#ff9aa5";
        const deletedNote = document.createElement("p");
        deletedNote.textContent = "Removed from DEVPAGES on " + new Date(domain.deleted_at).toLocaleDateString();
        deletedNote.style.cssText = "margin:10px 0 2px;color:#9aaac0;font-size:13px";
        card.append(deletedNote);
        list.append(card);
        continue;
      }

      const siteActions = document.createElement("div");
      siteActions.style.cssText = "display:flex;gap:9px;flex-wrap:wrap;margin:12px 0 4px";
      const copyDomain = document.createElement("button");
      copyDomain.type = "button";
      copyDomain.textContent = "▢  Copy domain";
      copyDomain.style.cssText = "flex:1;min-width:125px;padding:10px 13px;border:1px solid #365078;border-radius:10px;background:#14243b;color:#eaf2ff;font:600 13px 'Space Grotesk',sans-serif;cursor:pointer";
      copyDomain.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(domain.hostname);
          copyDomain.textContent = "✓  Copied";
          showMessage(domain.hostname + " copied to clipboard.");
          setTimeout(() => { copyDomain.textContent = "▢  Copy domain"; }, 1800);
        } catch {
          const field = document.createElement("textarea");
          field.value = domain.hostname;
          field.style.position = "fixed";
          field.style.opacity = "0";
          document.body.append(field);
          field.select();
          const copied = document.execCommand("copy");
          field.remove();
          if (copied) {
            copyDomain.textContent = "✓  Copied";
            showMessage(domain.hostname + " copied to clipboard.");
            setTimeout(() => { copyDomain.textContent = "▢  Copy domain"; }, 1800);
          } else {
            showMessage("Could not copy automatically. Domain: " + domain.hostname, "error");
          }
        }
      });
      const visitSite = document.createElement("a");
      visitSite.href = "https://" + domain.hostname;
      visitSite.target = "_blank";
      visitSite.rel = "noopener noreferrer";
      visitSite.textContent = "↗  Visit site";
      visitSite.style.cssText = "flex:1;min-width:125px;display:flex;align-items:center;justify-content:center;padding:10px 13px;border:1px solid #2878ff;border-radius:10px;background:linear-gradient(110deg,#1765df,#168fc4);color:#fff;text-decoration:none;font:600 13px 'Space Grotesk',sans-serif";
      siteActions.append(copyDomain,visitSite);
      card.append(siteActions);

      if (domain.expires_at && domain.status === "active") {
        const expiresAt = new Date(domain.expires_at).getTime();
        const cycleMs = 30 * 86400000;
        const updateCountdown = () => {
          const remaining = Math.max(0, expiresAt - Date.now());
          const elapsed = Math.min(100, Math.max(0, ((cycleMs - remaining) / cycleMs) * 100));
          countdown.style.background = "linear-gradient(90deg,#176fe8 0%,#258cff " + elapsed + "%,#263447 " + elapsed + "%,#263447 100%)";
          countdown.style.borderColor = elapsed > 0 ? "#2878ff" : "#3b506b";
          if (remaining <= 0) {
            countdown.textContent = "30-day period complete · Hosting suspension processing";
            countdown.style.background = "linear-gradient(90deg,#176fe8 100%,#263447 100%)";
          } else {
            const days = Math.floor(remaining / 86400000);
            const hours = Math.floor((remaining % 86400000) / 3600000);
            const minutes = Math.floor((remaining % 3600000) / 60000);
            const seconds = Math.floor((remaining % 60000) / 1000);
            countdown.textContent = days + "d " + String(hours).padStart(2,"0") + "h " + String(minutes).padStart(2,"0") + "m " + String(seconds).padStart(2,"0") + "s remaining · renews every 30 days";
          }
        };
        updateCountdown();
        const countdownTimer = setInterval(updateCountdown, 1000);
        window.addEventListener("pagehide", () => clearInterval(countdownTimer), { once:true });
        card.append(countdown);
      } else if (domain.status === "suspended") {
        countdown.textContent = "Subscription expired · Website suspended";
        countdown.textContent = "Subscription expired · Renew for ₦5,500 →";
        countdown.disabled = false;
        countdown.style.cursor = "pointer";
        countdown.style.background = "linear-gradient(90deg,#176fe8,#258cff)";
        countdown.style.borderColor = "#2878ff";
        countdown.addEventListener("click", () => card.querySelector(".auth-submit")?.click());
        card.append(countdown);
      } else if (domain.expires_at) {
        countdown.textContent = (domain.is_expired ? "Subscription expired" : domain.days_remaining + " day(s) remaining") + " · Expires " + new Date(domain.expires_at).toLocaleDateString();
        card.append(countdown);
      } else if (domain.status === "provisioning") {
        countdown.textContent = "Hosting address created · ready for your first website upload";
        card.append(countdown);
      } else {
        countdown.textContent = "Awaiting setup payment";
        card.append(countdown);
      }
      const cardActions = document.createElement("details");
      cardActions.style.cssText = "position:absolute;top:14px;right:14px;z-index:5";
      card.style.position = "relative";
      const actionToggle = document.createElement("summary");
      actionToggle.textContent = "⋯";
      actionToggle.setAttribute("aria-label","Website options");
      actionToggle.title = "Website options";
      actionToggle.style.cssText = "list-style:none;cursor:pointer;display:grid;place-items:center;width:36px;height:36px;border:1px solid #304563;border-radius:11px;background:#111f33;color:#dceaff;font-size:23px;line-height:1";
      const actionMenu = document.createElement("div");
      actionMenu.style.cssText = "position:absolute;right:0;top:43px;min-width:190px;padding:6px;border:1px solid #304563;border-radius:13px;background:#101c2d;box-shadow:0 16px 38px #0009;display:grid;gap:4px";
      const reconnect = document.createElement("button");
      reconnect.type = "button";
      reconnect.textContent = "↻  Reconnect Hosting";
      reconnect.style.cssText = "width:100%;text-align:left;padding:11px 12px;border:0;border-radius:8px;background:transparent;color:#e8f1ff;font:500 14px 'Space Grotesk',sans-serif;cursor:pointer";
      reconnect.addEventListener("mouseenter",()=>reconnect.style.background="#1b3150");
      reconnect.addEventListener("mouseleave",()=>reconnect.style.background="transparent");
      reconnect.addEventListener("click", async () => {
        cardActions.open = false;
        reconnect.disabled = true;
        reconnect.textContent = "Reconnecting…";
        try {
          const session = await supabase.auth.getSession();
          const accessToken = session.data.session?.access_token;
          const response = await fetch("/api/hosting/reconnect", {
            method: "POST",
            headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
            body: JSON.stringify({ domain_id: domain.id })
          });
          const result = await response.json();
          if (!response.ok || !result.success) throw new Error(result.error || "Hosting could not be reconnected.");
          showMessage(result.message || "Hosting connection restored.");
          await loadBillingStatus(user);
        } catch (error) {
          showMessage(error.message || "Hosting could not be reconnected. Please contact DEVPAGES support.", "error");
        } finally {
          reconnect.disabled = false;
          reconnect.textContent = "↻  Reconnect Hosting";
        }
      });
      actionMenu.append(reconnect);
      const deleteDomain = document.createElement("button");
      deleteDomain.type = "button";
      deleteDomain.textContent = "⌫  Delete Domain";
      deleteDomain.style.cssText = "width:100%;text-align:left;padding:11px 12px;border:0;border-radius:8px;background:transparent;color:#ff8b94;font:500 14px 'Space Grotesk',sans-serif;cursor:pointer";
      deleteDomain.addEventListener("mouseenter",()=>deleteDomain.style.background="#3a202b");
      deleteDomain.addEventListener("mouseleave",()=>deleteDomain.style.background="transparent");
      deleteDomain.addEventListener("click", async () => {
        cardActions.open = false;
        const confirmed = window.confirm(
          "Delete " + domain.hostname + "?\n\nThis permanently removes the website from DEVPAGES hosting and takes it offline. Other domains will not be affected. Payment history will be kept. This cannot be undone."
        );
        if (!confirmed) return;
        deleteDomain.disabled = true;
        deleteDomain.textContent = "Deleting…";
        try {
          const session = await supabase.auth.getSession();
          const accessToken = session.data.session?.access_token;
          const response = await fetch("/api/domains/delete", {
            method: "POST",
            headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
            body: JSON.stringify({ domain_id: domain.id })
          });
          const result = await response.json();
          if (!response.ok || !result.success) throw new Error(result.error || "Domain could not be deleted.");
          showMessage(result.message || "Domain deleted successfully.");
          await loadBillingStatus(user);
        } catch (error) {
          showMessage(error.message || "Could not delete this domain. Please try again.", "error");
          deleteDomain.disabled = false;
          deleteDomain.textContent = "⌫  Delete Domain";
        }
      });
      actionMenu.append(deleteDomain);
      cardActions.append(actionToggle,actionMenu);
      card.append(cardActions);
      if (domain.status === "pending_payment" || domain.status === "suspended") {
        const button = document.createElement("button"); button.className = "auth-submit";
        const purpose = domain.status === "pending_payment" ? "setup" : "renewal";
        button.textContent = purpose === "setup" ? "Pay ₦16,000 setup →" : "Renew for ₦5,500 →";
        if (purpose === "renewal") button.style.display = "none";
        button.addEventListener("click", async () => {
          button.disabled = true; button.textContent = "Opening secure checkout…";
          try {
            const res = await fetch("/api/paystack/initialize", { method:"POST", headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"}, body:JSON.stringify({domain_id:domain.id,purpose}) });
            const data = await res.json(); if (!res.ok) throw new Error(data.error || "Checkout could not start.");
            if (data.internal_complete) {
              showMessage(purpose === "setup" ? "Website setup completed successfully." : "Hosting renewed successfully.");
              await loadBillingStatus(user);
              return;
            }
            if (!data.authorization_url) throw new Error(data.error || "Checkout could not start.");
            location.assign(data.authorization_url);
          } catch(error) { showMessage(error.message,"error"); button.disabled=false; button.textContent=purpose==="setup"?"Pay ₦16,000 setup →":"Renew for ₦5,500 →"; }
        });
        card.append(button);
      }
      if (domain.status === "active" || domain.status === "provisioning") {
        const upload = document.createElement("input");
        upload.type = "file"; upload.accept = ".zip,application/zip"; upload.setAttribute("aria-label","Choose website ZIP");
        upload.style.cssText = "display:block;margin-top:12px;max-width:100%";
        upload.addEventListener("change", async () => {
          const archive = upload.files?.[0]; if (!archive) return;
          if (archive.size > 12 * 1024 * 1024) { showMessage("ZIP must be 12 MB or smaller.","error"); upload.value=""; return; }
          try {
            showMessage("Preparing website files…");
            const JSZip = (await import("https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm")).default;
            const zip = await JSZip.loadAsync(archive);
            const files = [];
            let totalBytes = 0;
            for (const [path, entry] of Object.entries(zip.files)) {
              const parts = path.split("/");
              if (entry.dir || path.startsWith("__MACOSX/") || path.endsWith(".DS_Store") || parts.some(part => [".git","node_modules",".wrangler","__MACOSX"].includes(part))) continue;
              if (parts.some(part => part === ".." || part === ".")) throw new Error("ZIP contains an unsafe file path.");
              if (path === "_worker.js" || path === "_worker.bundle" || path === "functions" || path.startsWith("functions/")) throw new Error("This ZIP contains a custom Worker or Pages Functions. DEVPAGES ZIP publishing currently supports static websites only.");
              const blob = await entry.async("blob");
              if (blob.size > 8 * 1024 * 1024) throw new Error("A website file is larger than 8 MB.");
              totalBytes += blob.size;
              if (totalBytes > 13 * 1024 * 1024) throw new Error("Your website files exceed the 13 MB total upload limit.");
              const base64 = await new Promise((resolve,reject) => {
                const reader = new FileReader(); reader.onload=()=>resolve(String(reader.result).split(",")[1]); reader.onerror=reject; reader.readAsDataURL(blob);
              });
              const ext = path.split(".").pop().toLowerCase();
              const mimeMap = {html:"text/html; charset=utf-8",htm:"text/html; charset=utf-8",css:"text/css; charset=utf-8",js:"text/javascript; charset=utf-8",mjs:"text/javascript; charset=utf-8",json:"application/json",svg:"image/svg+xml",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",gif:"image/gif",ico:"image/x-icon",txt:"text/plain; charset=utf-8",xml:"application/xml",pdf:"application/pdf",woff:"font/woff",woff2:"font/woff2"};
              files.push({path,content:base64,content_type:mimeMap[ext]||blob.type||"application/octet-stream"});
              if (files.length > 1000) throw new Error("ZIP contains more than 1,000 files.");
            }
            if (!files.some(file => file.path.toLowerCase() === "index.html")) {
              const nestedIndex = files.find(file => file.path.toLowerCase().endsWith("/index.html"));
              const prefix = nestedIndex?.path.split("/")[0];
              if (!prefix || !files.every(file => file.path.startsWith(prefix + "/"))) throw new Error("Place index.html at the root of your website ZIP, or ZIP one single website folder.");
              for (const file of files) file.path = file.path.slice(prefix.length + 1);
            }
            const homepage = files.find(file => file.path.toLowerCase() === "index.html");
            if (homepage) homepage.path = "index.html";
            if (!homepage) throw new Error("Your ZIP must contain an index.html homepage at its root.");
            const response = await fetch("/api/domains/deploy", {method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({domain_id:domain.id,files})});
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.error || "Website publishing failed.");
            showMessage("Website files uploaded. Your website is being prepared for launch.");
            await loadBillingStatus(user);
          } catch(error) { showMessage(error.message || "Could not publish website.","error"); }
          finally { upload.value=""; }
        });
        const uploadLabel=document.createElement("p"); uploadLabel.textContent="Publish or update your website (ZIP, max 12 MB):";
        card.append(uploadLabel,upload);
      }
      list.append(card);
    }
    if (cloudMenu) {
      const selectedLabel = selectedCloud === "all" ? "All DevClouds" : (payload.hosting_accounts || []).find(a => a.account_id === selectedCloud)?.label || "selected DevCloud";
      applyCloudFilter(selectedCloud, selectedLabel);
    }

    // Update only hosting-dependent controls when the optional probe finishes.
    // Website history and payment information have already rendered by then.
    void hostingHealthPromise.then(health => {
      const connected = Boolean(health?.connected);
      const diagnostic = health?.code ? health.message + " (Code: " + health.code + ")" : (health?.message || "Hosting status unavailable.");
      if ($("hosting-connection-status")) $("hosting-connection-status").textContent = diagnostic;
      if ($("cloudflare-status")) $("cloudflare-status").textContent = diagnostic;
      if ($("project-status")) $("project-status").textContent = connected ? "Hosting access enabled" : "Hosting connection needs attention";
      if ($("hosting-setup-screen")) $("hosting-setup-screen").hidden = connected;
      if ($("domains-section")) $("domains-section").hidden = !(connected || hasWebsiteHistory);
      if (domainForm) {
        for (const control of domainForm.elements) control.disabled = !connected;
        domainForm.style.opacity = connected ? "1" : ".45";
      }
      const empty = $("websites-empty-state");
      if (empty && !hasWebsiteHistory) {
        const copy = empty.querySelector("p");
        if (copy) copy.textContent = connected
          ? "No websites yet. Create your first DEVPAGES hosting address using the form above."
          : "No website records yet. Your account is ready; hosting connection needs attention before you can create a website.";
      }
    });
  } catch (error) {
    const detail = error.message || "Could not load billing details.";
    for (const id of ["member-website-count","member-active-website-count","member-custom-domain-count"]) {
      const node = $(id);
      if (node) node.textContent = "Unavailable";
    }
    if ($("member-website-caption")) $("member-website-caption").textContent = "Website records could not load";
    if ($("member-custom-domain-caption")) $("member-custom-domain-caption").textContent = "Domain records could not load";
    if (summary) summary.textContent = "Website information could not load: " + detail;
    const websitesEmpty = $("websites-empty-state");
    if (websitesEmpty) {
      websitesEmpty.hidden = false;
      const copy = websitesEmpty.querySelector("p");
      if (copy) copy.textContent = "DEVPAGES could not retrieve your website records. Your account has not been changed. Try loading them again.";
      let retry = websitesEmpty.querySelector("[data-retry-billing]");
      if (!retry) {
        retry = document.createElement("button");
        retry.type = "button";
        retry.dataset.retryBilling = "1";
        retry.className = "auth-submit";
        retry.textContent = "Retry loading websites ↻";
        retry.style.marginTop = "14px";
        retry.addEventListener("click", () => {
          retry.disabled = true;
          retry.textContent = "Loading…";
          loadBillingStatus(user).finally(() => {
            if (retry.isConnected) {
              retry.disabled = false;
              retry.textContent = "Retry loading websites ↻";
            }
          });
        });
        websitesEmpty.append(retry);
      }
    }
    const setupScreen = $("hosting-setup-screen");
    if (setupScreen) setupScreen.hidden = false;
    const connectionStatus = $("hosting-connection-status");
    if (connectionStatus) connectionStatus.textContent = detail;
    const domainForm = $("domain-create-form");
    if (domainForm) {
      for (const control of domainForm.elements) control.disabled = true;
      domainForm.style.opacity = ".45";
    }
    console.error("DEVPAGES website data load failed:", error);
  }
}

async function loadPaymentHistory(user) {
  const history = $("payment-history");
  if (!history) return;
  const totalPaid = $("billing-total-paid");
  const successfulCount = $("billing-success-count");
  const pendingCount = $("billing-pending-count");
  const renderState = (title, description, retry = true) => {
    history.replaceChildren();
    const state = document.createElement("div");
    state.className = "billing-state billing-state-error";
    const heading = document.createElement("strong");
    heading.textContent = title;
    const detail = document.createElement("p");
    detail.textContent = description;
    state.append(heading, detail);
    if (retry) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "billing-refresh-button";
      button.textContent = "↻ Try again";
      button.addEventListener("click", () => loadPaymentHistory(user));
      state.append(button);
    }
    history.append(state);
  };

  // Empty accounts start with their real zero state; successful API results
  // replace these values with the member's actual totals.
  history.replaceChildren();
  const initialEmpty = document.createElement("div");
  initialEmpty.className = "billing-state";
  const initialTitle = document.createElement("strong");
  initialTitle.textContent = "No payments yet";
  const initialCopy = document.createElement("p");
  initialCopy.textContent = "Your payment history will appear here after your first transaction.";
  initialEmpty.append(initialTitle, initialCopy);
  history.append(initialEmpty);
  if (totalPaid) totalPaid.textContent = "₦0";
  if (successfulCount) successfulCount.textContent = "0";
  if (pendingCount) pendingCount.textContent = "0";
  if ($("member-total-paid")) $("member-total-paid").textContent = "₦0";
  if ($("member-payment-caption")) $("member-payment-caption").textContent = "0 successful · 0 pending";

  try {
    const { data: sessionData, error: sessionError } = await getAccountSession();
    if (sessionError) throw sessionError;
    const token = sessionData.session?.access_token;
    if (!token) throw new Error("Your session has expired. Please sign in again.");
    const { response, payload } = await fetchAccountJson("/api/billing/payments", {
      headers: { Authorization: "Bearer " + token, "Cache-Control": "no-store" }
    }, 15000);
    if (!response.ok) throw new Error(payload.error || "Payment history is unavailable.");
    const payments = Array.isArray(payload.payments) ? payload.payments : [];
    const summary = payload.summary || {};
    const money = value => "₦" + (Number(value || 0) / 100).toLocaleString("en-NG", {maximumFractionDigits:0});
    if (totalPaid) totalPaid.textContent = money(summary.total_paid_kobo);
    if (successfulCount) successfulCount.textContent = String(summary.successful_count ?? 0);
    if (pendingCount) pendingCount.textContent = String(summary.pending_count ?? 0);
    if ($("member-total-paid")) $("member-total-paid").textContent = money(summary.total_paid_kobo);
    if ($("member-payment-caption")) $("member-payment-caption").textContent =
      String(summary.successful_count ?? 0) + " real successful · " + String(summary.pending_count ?? 0) + " real pending" +
      (summary.demo_count ? " · " + summary.demo_count + " simulated test records" : "");
    history.replaceChildren();
    if (payload.demo_mode && payments.some(payment => payment.simulated)) {
      const demoNotice = document.createElement("div");
      demoNotice.className = "billing-state";
      demoNotice.style.cssText = "margin-bottom:12px;border:1px dashed #4d83c8;background:#10213a";
      const demoTitle = document.createElement("strong");
      demoTitle.textContent = "TEST MODE · SIMULATED PAYMENT RECORDS";
      const demoCopy = document.createElement("p");
      demoCopy.textContent = "These sample transactions are for account testing only. No money was collected, and they are excluded from your real payment totals.";
      demoNotice.append(demoTitle, demoCopy);
      history.append(demoNotice);
    }

    if (!payments.length) {
      const empty = document.createElement("div");
      empty.className = "billing-state";
      const icon = document.createElement("span");
      icon.className = "billing-empty-icon";
      icon.textContent = "↗";
      const title = document.createElement("strong");
      title.textContent = "No payments yet";
      const copy = document.createElement("p");
      copy.textContent = "When you make a DEVPAGES hosting payment, your transaction will appear here.";
      empty.append(icon, title, copy);
      history.append(empty);
      return;
    }

    for (const payment of payments) {
      const row = document.createElement("article");
      row.className = "payment-history-card";
      const icon = document.createElement("span");
      icon.className = "payment-history-icon " + (payment.simulated ? "is-pending" : payment.status === "success" ? "is-success" : payment.status === "pending" ? "is-pending" : "is-failed");
      icon.textContent = payment.simulated ? "T" : payment.status === "success" ? "✓" : payment.status === "pending" ? "◷" : "↗";
      icon.setAttribute("aria-hidden", "true");

      const main = document.createElement("div");
      main.className = "payment-history-main";
      const title = document.createElement("strong");
      title.textContent = payment.purpose === "setup" ? "Website setup" : payment.purpose === "renewal" ? "Hosting renewal" :
        payment.purpose === "domain_registration" ? "Domain registration · " + (payment.domain_name || "Custom domain") :
        (payment.purpose || "Hosting payment").replace(/[_-]+/g, " ");
      const meta = document.createElement("small");
      const date = new Date(payment.paid_at || payment.created_at);
      meta.textContent = (Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString("en-NG", {day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"})) +
        (payment.simulated ? " · TEST RECORD — no payment collected" : "");
      main.append(title, meta);
      if (payment.reference) {
        const reference = document.createElement("button");
        reference.type = "button";
        reference.className = "payment-reference-copy";
        reference.textContent = "Ref: " + payment.reference + "  ·  Copy";
        reference.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(payment.reference);
            reference.textContent = "✓ Reference copied";
          } catch {
            reference.textContent = "Reference: " + payment.reference;
          }
        });
        main.append(reference);
      }

      const side = document.createElement("div");
      side.className = "payment-history-side";
      const amount = document.createElement("strong");
      amount.className = "payment-history-amount";
      amount.textContent = money(payment.amount_kobo);
      const status = document.createElement("span");
      status.className = "payment-status-badge " + (payment.simulated ? "is-pending" : payment.status === "success" ? "is-success" : payment.status === "pending" ? "is-pending" : "is-failed");
      status.textContent = payment.simulated
        ? "TEST · Simulated " + (payment.status === "success" ? "success" : payment.status === "pending" ? "pending" : "failed")
        : payment.status === "success" ? "Successful" : payment.status === "pending" ? "Pending" : (payment.status || "Unknown");
      side.append(amount, status);
      row.append(icon, main, side);

      if (payment.status === "pending" && payment.reference && !payment.simulated) {
        const verify = document.createElement("button");
        verify.type = "button";
        verify.className = "payment-verify-button";
        verify.textContent = "Verify payment";
        verify.addEventListener("click", async () => {
          verify.disabled = true;
          verify.textContent = "Verifying…";
          try {
            const result = await fetch("/api/paystack/verify", {
              method: "POST",
              headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
              body: JSON.stringify({reference: payment.reference})
            });
            const checked = await result.json();
            if (!result.ok || !checked.success) throw new Error(checked.error || "Payment is not confirmed yet.");
            showMessage("Payment confirmed. Your hosting record has been updated.");
            await Promise.all([loadPaymentHistory(user), loadBillingStatus(user)]);
          } catch (error) {
            showMessage(error.message || "Could not verify payment.", "error");
            verify.disabled = false;
            verify.textContent = "Verify payment";
          }
        });
        row.append(verify);
      }
      history.append(row);
    }
  } catch (error) {
    if (totalPaid) totalPaid.textContent = "Unavailable";
    if (successfulCount) successfulCount.textContent = "—";
    if (pendingCount) pendingCount.textContent = "—";
    if ($("member-total-paid")) $("member-total-paid").textContent = "Unavailable";
    if ($("member-payment-caption")) $("member-payment-caption").textContent = "Payment summary could not load";
    renderState("Payment history couldn't load", error.message || "Check your connection and try again.");
  }
}

$("refresh-payment-history")?.addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "↻ Refreshing…";
  try {
    const { data } = await getAccountSession();
    if (!data.session?.user) throw new Error("Your session has expired. Please sign in again.");
    await loadPaymentHistory(data.session.user);
  } catch (error) {
    showMessage(error.message || "Could not refresh payment history.", "error");
  } finally {
    button.disabled = false;
    button.textContent = "↻ Refresh";
  }
});

const domainForm = $("domain-create-form");
const domainNameInput = $("new-domain-name");
const suggestionPanel = $("domain-suggestions");
if (domainForm && domainNameInput && suggestionPanel) {
  let lastSuggestionBase = "";
  let dismissedSuggestions = new Set();
  const normalizeSuggestionBase = (value) => value.trim().toLowerCase()
    .replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.pages\.dev$/, "")
    .replace(/[^a-z0-9-]/g, "").replace(/^-+|-+$/g, "").slice(0, 50);
  const renderDomainSuggestions = () => {
    const base = normalizeSuggestionBase(domainNameInput.value);
    if (base !== lastSuggestionBase) {
      lastSuggestionBase = base;
      dismissedSuggestions = new Set();
    }
    suggestionPanel.replaceChildren();
    if (!base || !/^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/.test(base)) {
      suggestionPanel.hidden = true;
      return;
    }
    const ideas = [base + "-web", base + "-digital", base + "-studio", base + "-online", "get-" + base]
      .filter((name, index, all) => name !== base && all.indexOf(name) === index && name.length <= 50 && /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/.test(name) && !dismissedSuggestions.has(name));
    if (!ideas.length) {
      suggestionPanel.hidden = true;
      return;
    }
    suggestionPanel.hidden = false;
    const heading = document.createElement("p");
    heading.textContent = "More name ideas · pages.dev";
    heading.style.cssText = "margin:12px 0 8px;color:#9eb5d3;font-size:12px;font-weight:600;letter-spacing:.04em";
    suggestionPanel.append(heading);
    for (const idea of ideas) {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;align-items:center;gap:8px;margin:6px 0;padding:8px 10px;border:1px solid #263b58;border-radius:10px;background:#0d1829";
      const choose = document.createElement("button");
      choose.type = "button";
      choose.textContent = idea + ".pages.dev";
      choose.style.cssText = "flex:1;min-width:0;text-align:left;border:0;background:transparent;color:#e8f2ff;font:500 13px 'Space Grotesk',sans-serif;cursor:pointer;overflow-wrap:anywhere";
      choose.addEventListener("click", () => {
        domainNameInput.value = idea + ".pages.dev";
        domainNameInput.focus();
        renderDomainSuggestions();
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.title = "Remove this suggestion";
      remove.setAttribute("aria-label", "Remove " + idea + ".pages.dev from suggestions");
      remove.style.cssText = "flex:0 0 30px;width:30px;height:30px;border:1px solid #354b68;border-radius:8px;background:#14243a;color:#a9bdd7;font-size:20px;line-height:1;cursor:pointer";
      remove.addEventListener("click", () => {
        dismissedSuggestions.add(idea);
        renderDomainSuggestions();
      });
      row.append(choose, remove);
      suggestionPanel.append(row);
    }
  };
  domainNameInput.addEventListener("input", renderDomainSuggestions);
  renderDomainSuggestions();
}
if (domainForm) domainForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = domainForm.querySelector("button[type=submit]");
  const enteredName = $("new-domain-name").value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const name = enteredName.endsWith(".pages.dev") ? enteredName.slice(0, -".pages.dev".length) : enteredName;
  setBusy(button,true,"Creating domain…");
  try {
    const {data:sessionData}=await supabase.auth.getSession();
    const response=await fetch("/api/domains/create",{method:"POST",headers:{Authorization:"Bearer "+sessionData.session.access_token,"Content-Type":"application/json"},body:JSON.stringify({name})});
    const result=await response.json();
    if(!response.ok)throw new Error(result.error||"Could not create domain.");
    if(result.name_changed || (result.domain?.hostname && result.domain.hostname !== name + ".pages.dev")) {
      const accepted=window.confirm(
        "Your requested address " + (result.requested_hostname || name + ".pages.dev") +
        " is not available exactly as entered.\\n\\nDEVPAGES can offer this address instead:\\n" +
        result.domain.hostname +
        "\\n\\nNo payment has been taken. Continue with this address?"
      );
      if(!accepted) {
        const removal=await fetch("/api/domains/delete",{method:"POST",headers:{Authorization:"Bearer "+sessionData.session.access_token,"Content-Type":"application/json"},body:JSON.stringify({domain_id:result.domain.id})});
        const removed=await removal.json();
        if(!removal.ok) throw new Error("No payment was taken, but DEVPAGES could not cancel the alternate address. You can remove it from your dashboard. " + (removed.error||""));
        showMessage("No payment was taken. The alternate address was cancelled. You can choose another name.");
        const {data:currentUser}=await supabase.auth.getUser();
        await loadBillingStatus(currentUser.user);
        return;
      }
      showMessage("Address confirmed: " + result.domain.hostname + ". Continue with setup.");
    }
    if(result.promo){showMessage("Your promotional domain " + result.domain.hostname + " has been created. Website publishing is the next step.");}
    else {
      const payment=await fetch("/api/paystack/initialize",{method:"POST",headers:{Authorization:"Bearer "+sessionData.session.access_token,"Content-Type":"application/json"},body:JSON.stringify({domain_id:result.domain.id,purpose:"setup"})});
      const checkout=await payment.json(); if(!payment.ok)throw new Error(checkout.error||"Could not start setup payment.");
      if(checkout.internal_complete){
        showMessage("Website setup completed successfully.");
        $("new-domain-name").value="";
        await loadBillingStatus();
        return;
      }
      if(!checkout.authorization_url)throw new Error(checkout.error||"Could not start setup payment.");
      location.assign(checkout.authorization_url); return;
    }
    $("new-domain-name").value="";
    await loadBillingStatus();
  }catch(error){showMessage(error.message,"error");}
  finally{setBusy(button,false);}
});


async function loadMemberDomainOrders(user) {
  const root = $("member-domain-orders");
  if (!root) return;
  const renderState = (title, description, retry = false) => {
    root.replaceChildren();
    const state = document.createElement("div");
    state.className = "billing-state" + (retry ? " billing-state-error" : "");
    const heading = document.createElement("strong");
    heading.textContent = title;
    const copy = document.createElement("p");
    copy.textContent = description;
    state.append(heading, copy);
    if (retry) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "billing-refresh-button";
      button.textContent = "↻ Try again";
      button.addEventListener("click", () => loadMemberDomainOrders(user));
      state.append(button);
    }
    root.append(state);
  };
  renderState("No custom domain orders yet", "Custom domains you purchase through Domain Centre will appear here.");
  try {
    // Use the already-persisted JWT directly for this read-only panel.
    // Calling the SDK session refresh first can consume 8 seconds before the
    // API request even starts, which made the panel appear to spin forever.
    let savedSession = readSavedAccountSession();
    if (!savedSession?.access_token ||
        (savedSession.expires_at && savedSession.expires_at * 1000 <= Date.now() + 15000)) {
      const refreshed = await getAccountSession();
      savedSession = refreshed.data?.session;
    }
    const token = savedSession?.access_token;
    if (!token) throw new Error("Your sign-in session has expired. Please sign in again.");
    const { response, payload } = await fetchAccountJson("/api/domain-orders/list", {
      headers: { Authorization: "Bearer " + token }
    }, 9000);
    if (!response.ok) throw new Error(payload.error || "Your domain orders could not be loaded.");
    const orders = Array.isArray(payload.orders) ? payload.orders : [];
    root.replaceChildren();
    if (!orders.length) {
      renderState("No custom domain orders yet", "Custom domains you purchase through Domain Centre will appear here. DEVPAGES hosting addresses are listed separately under My websites.");
      return;
    }
    for (const order of orders) {
      const card = document.createElement("article");
      card.className = "member-domain-order";
      const main = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = order.domain_name || "Custom domain";
      const meta = document.createElement("small");
      const date = new Date(String(order.created_at || "").replace(" ", "T") + (String(order.created_at || "").includes("Z") ? "" : "Z"));
      meta.textContent = "Ordered " + (Number.isNaN(date.getTime()) ? "date unavailable" : date.toLocaleDateString("en-NG", {day:"numeric",month:"short",year:"numeric"}));
      main.append(name, meta);
      const status = document.createElement("span");
      const registration = String(order.registration_status || "not_started").toLowerCase();
      const payment = String(order.status || "pending").toLowerCase();
      status.className = "member-order-status " + (registration === "registered" ? "is-success" : registration === "failed" ? "is-error" : "is-pending");
      status.textContent = registration === "registered" ? "Registered" :
        registration === "failed" ? "Needs attention" :
        ["provider_processing","setup_submitted","processing"].includes(registration) ? "Registration processing" :
        payment === "paid" ? "Payment confirmed" : "Awaiting payment";
      card.append(main, status);
      const details = document.createElement("p");
      details.textContent = "DNS: " + String(order.dns_status || "not started").replace(/[_-]+/g, " ") +
        (order.expires_at ? " · Expires " + new Date(order.expires_at).toLocaleDateString("en-NG") : "");
      card.append(details);
      root.append(card);
    }
  } catch (error) {
    renderState("Domain orders couldn't load", error?.message || "Check your connection and try again.", true);
    console.error("DEVPAGES member domain orders failed:", error);
  }
}

$("refresh-member-orders")?.addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "↻ Refreshing…";
  try {
    const { data } = await getAccountSession();
    await loadMemberDomainOrders(data?.session?.user);
  } finally {
    button.disabled = false;
    button.textContent = "↻ Refresh";
  }
});

if (signupForm || loginForm) {
  const { data } = await supabase.auth.getSession();
  if (data.session) location.replace("/account.html");
}
