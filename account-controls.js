/* Independent account navigation and sign-out.
   This is intentionally a classic script: it does not depend on any ES module,
   Supabase CDN import, or dashboard data request to make the controls respond. */
(function () {
  "use strict";

  const root = document.getElementById("private-dashboard");
  if (!root) return;

  const $ = (id) => document.getElementById(id);
  const pageNames = {
    overview: "Overview",
    websites: "My websites",
    domains: "Domain Centre",
    profile: "Developer profile",
    billing: "Billing & payments",
    partner: "Partner programme"
  };

  function setPage(page, updateUrl) {
    if (!Object.prototype.hasOwnProperty.call(pageNames, page)) page = "overview";
    document.querySelectorAll("[data-dashboard-view]").forEach((view) => {
      const active = view.dataset.dashboardView === page;
      view.hidden = !active;
      view.classList.toggle("is-current", active);
    });
    document.querySelectorAll("[data-dashboard-page]").forEach((button) => {
      const active = button.dataset.dashboardPage === page;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    const title = $("workspace-page-title");
    if (title) title.textContent = pageNames[page];
    if (updateUrl && window.location.hash !== "#" + page) {
      window.history.replaceState(null, "", "#" + page);
    }
    closeMenu();
  }

  function closeMenu() {
    root.classList.remove("menu-open");
    const toggle = $("workspace-menu-toggle");
    if (toggle) {
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-label", "Open dashboard navigation");
    }
  }

  function toggleMenu() {
    const open = !root.classList.contains("menu-open");
    root.classList.toggle("menu-open", open);
    const toggle = $("workspace-menu-toggle");
    if (toggle) {
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Close dashboard navigation" : "Open dashboard navigation");
    }
  }

  function showMessage(message, type) {
    const output = $("auth-message");
    if (!output) return;
    output.textContent = message;
    output.className = "auth-message show " + (type || "error");
  }

  async function signOut(button) {
    if (button.disabled) return;
    button.disabled = true;
    const originalText = button.textContent;
    button.textContent = "Signing out…";
    const storageKey = "sb-xkkczzhjffocfywjlukr-auth-token";

    try {
      let session = null;
      try {
        const raw = window.localStorage.getItem(storageKey);
        session = raw ? JSON.parse(raw) : null;
      } catch (storageError) {
        throw new Error("Your browser is blocking access to the saved sign-in session. Please allow site storage and try again.");
      }

      const accessToken = session && (session.access_token || session.currentSession?.access_token);
      let remoteLogoutConfirmed = false;
      if (accessToken) {
        try {
          const response = await fetch("https://xkkczzhjffocfywjlukr.supabase.co/auth/v1/logout", {
            method: "POST",
            headers: {
              "apikey": "sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN",
              "Authorization": "Bearer " + accessToken
            },
            cache: "no-store"
          });
          remoteLogoutConfirmed = response.ok || response.status === 401;
        } catch (networkError) {
          // Clear this browser's session even if the remote revocation endpoint is unreachable.
        }
      }

      try { window.localStorage.removeItem(storageKey); } catch (storageError) {}
      try { window.sessionStorage.removeItem(storageKey); } catch (storageError) {}
      try { window.sessionStorage.removeItem("devpages_partner_invite"); } catch (storageError) {}

      if (!remoteLogoutConfirmed && accessToken) {
        showMessage("Signed out on this device. The server could not confirm remote session revocation.", "error");
      }
      window.location.replace("/login.html");
    } catch (error) {
      showMessage(error && error.message ? error.message : "Could not sign out. Please try again.", "error");
      button.disabled = false;
      button.textContent = originalText || "Sign out";
    }
  }

  document.addEventListener("click", function (event) {
    const target = event.target instanceof Element ? event.target : event.target && event.target.parentElement;
    if (!target) return;

    const nav = target.closest("[data-dashboard-page]");
    const quickLink = target.closest("[data-go-page]");
    const menuButton = target.closest("#workspace-menu-toggle");
    const overlay = target.closest("#workspace-overlay");
    const signout = target.closest("#signout-button, #mobile-signout-button");

    if (nav) {
      event.preventDefault();
      setPage(nav.dataset.dashboardPage, true);
      return;
    }
    if (quickLink) {
      event.preventDefault();
      setPage(quickLink.dataset.goPage, true);
      return;
    }
    if (menuButton) {
      event.preventDefault();
      toggleMenu();
      return;
    }
    if (overlay) {
      closeMenu();
      return;
    }
    if (signout) {
      event.preventDefault();
      signOut(signout);
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeMenu();
  });

  window.addEventListener("hashchange", function () {
    setPage(window.location.hash.slice(1), false);
  });

  setPage(window.location.hash.slice(1), false);
  root.classList.add("dashboard-controls-ready");

  // Final watchdog only: if the data module never starts, replace the static
  // HTML loader with a recoverable error instead of leaving an endless spinner.
  window.setTimeout(function () {
    const panel = $("member-domain-orders");
    if (!panel || !panel.isConnected || !panel.querySelector(".billing-loader")) return;
    panel.replaceChildren();
    const state = document.createElement("div");
    state.className = "billing-state billing-state-error";
    const heading = document.createElement("strong");
    heading.textContent = "Domain orders could not be loaded";
    const copy = document.createElement("p");
    copy.textContent = "The dashboard data script did not finish. Your saved records have not been changed.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "billing-refresh-button";
    retry.textContent = "↻ Reload dashboard";
    retry.addEventListener("click", function () { window.location.reload(); });
    state.append(heading, copy, retry);
    panel.append(state);
  }, 15000);
})();
