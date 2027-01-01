(function () {
  var $ = function (id) { return document.getElementById(id); };
  var loginView = $("login"), dashView = $("dash"), boot = $("boot"), logoutBtn = $("logout");
  var loginForm = $("loginForm"), loginBtn = $("loginBtn"), passkeyStep = $("passkeyStep");
  var passkeyBtn = $("passkeyBtn"), cancelPasskey = $("cancelPasskey");
  var days = 7, loadVersion = 0;
  var passkeyChallenge = null;
  var recoveryMode = false, recoveryReceiptFromLogin = false;
  var securityStage = null, securityVersion = 0, securityBusy = false, atPasskeyLimit = false;
  var recoveryResult = $("recoveryResult"), recoveryToggle = $("recoveryToggle");
  var addBackupPasskey = $("addBackupPasskey"), rotateRecoveryCode = $("rotateRecoveryCode");
  var securityPasskeyBtn = $("securityPasskeyBtn"), cancelSecurityStep = $("cancelSecurityStep");
  var sessionDialog = $("endSessionDialog"), refreshSessions = $("refreshAnalyticsSessions");
  var confirmEndSession = $("confirmEndAnalyticsSession"), cancelEndSession = $("keepAnalyticsSession");
  var sessionButtons = [], sessionActivityVersion = 0, sessionDialogVersion = 0;
  var sessionListBusy = false, sessionDialogBusy = false, selectedSession = null, endSessionChallenge = null;
  var sessionTimestamp = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium", timeStyle: "short", timeZone: "America/Nassau"
  });


  function show(which) {
    var openingDashboard = which === "dash" && dashView.hidden;
    boot.hidden = true;
    loginView.hidden = which !== "login";
    dashView.hidden = which !== "dash";
    logoutBtn.hidden = which !== "dash";
    $("accountSecurityLink").hidden = which !== "dash";
    document.title = (which === "dash" ? "Analytics" : "Analytics sign-in") + " | Meridian AI Solutions";
    if (which === "login") {
      ["kViews", "kVisitors", "kRatio", "chart", "lPages", "lRefs", "lCountries", "lDevices", "updated"].forEach(function (id) {
        $(id).replaceChildren();
      });
      renderLeads();
      atPasskeyLimit = false;
      $("securitySummary").textContent = "Add a backup passkey on a second device or security key.";
      rotateRecoveryCode.textContent = "Generate recovery code";
      clearRecoveryResult();
      endSecurityStep();
      resetSessionActivity();
      showCredentials();
    }
    if (openingDashboard) {
      refreshSecurityStatus();
      loadSessionActivity();
    }
  }

  function showCredentials() {
    passkeyChallenge = null;
    passkeyStep.hidden = true;
    loginForm.hidden = false;
    $("password").value = "";
    $("recoveryCode").value = "";
    $("email").focus();
  }

  function setRecoveryMode(active) {
    recoveryMode = active;
    $("recoveryFields").hidden = !active;
    $("recoveryCode").disabled = !active;
    $("recoveryCode").required = active;
    if (!active) $("recoveryCode").value = "";
    recoveryToggle.textContent = active ? "Use a passkey instead" : "Use a recovery code";
    recoveryToggle.setAttribute("aria-expanded", String(active));
  }

  function isChallenge(value, mode) {
    return value && value.challengeId && value.options && value.mode === mode;
  }

  function showPasskey(challenge) {
    passkeyChallenge = challenge;
    if (recoveryMode) {
      $("passkeyHelp").textContent = "Create a replacement passkey to finish recovery. You’ll receive a fresh recovery code.";
      passkeyBtn.textContent = "Create replacement passkey";
    } else if (challenge.mode === "register") {
      $("passkeyHelp").textContent = "Create your analytics passkey with your device’s screen lock or a security key.";
      passkeyBtn.textContent = "Create passkey";
    } else {
      $("passkeyHelp").textContent = "Use one of your analytics passkeys. Your device may ask for your screen lock or security key.";
      passkeyBtn.textContent = "Verify passkey";
    }
    loginForm.hidden = true;
    passkeyStep.hidden = false;
    setMsg("");
    passkeyBtn.focus();
  }

  function post(path, body) {
    return fetch(path, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
  }

  function setMsg(text, info) {
    var m = $("loginMsg");
    m.textContent = text || "";
    m.className = "ad-msg" + (info ? " is-info" : "");
  }

  function setSecurityMsg(text, info) {
    var message = $("securityMsg");
    message.textContent = text || "";
    message.className = "ad-msg" + (info ? " is-info" : "");
  }

  function syncSecurityButtons() {
    var managing = securityBusy || Boolean(securityStage) || !recoveryResult.hidden;
    addBackupPasskey.disabled = managing || atPasskeyLimit;
    rotateRecoveryCode.disabled = managing;
    securityPasskeyBtn.disabled = securityBusy;
    cancelSecurityStep.disabled = securityBusy;
    syncSessionButtons();
  }

  function endSecurityStep(text, info) {
    securityVersion++;
    securityStage = null;
    securityBusy = false;
    $("securityActions").hidden = false;
    $("securityStep").hidden = true;
    setSecurityMsg(text, info);
    syncSecurityButtons();
  }

  function showSecurityStep(action, challenge) {
    var addingBackup = challenge.mode === "register";
    securityStage = { action: action, challenge: challenge };
    if (addingBackup) {
      $("securityHelp").textContent = "Use a different device or security key to create your backup passkey.";
    } else if (action === "rotate-recovery") {
      $("securityHelp").textContent = "Verify a passkey to issue a new recovery code. The previous code will stop working.";
    } else {
      $("securityHelp").textContent = "Verify a passkey already on this account before adding a backup.";
    }
    securityPasskeyBtn.textContent = addingBackup ? "Create backup passkey" : "Verify passkey";
    $("securityActions").hidden = true;
    $("securityStep").hidden = false;
    setSecurityMsg("");
  }

  function clearRecoveryResult() {
    recoveryResult.hidden = true;
    recoveryReceiptFromLogin = false;
    $("issuedRecoveryCode").textContent = "";
    syncSecurityButtons();
  }

  function showRecoveryResult(code, afterRecovery) {
    recoveryReceiptFromLogin = afterRecovery;
    $("issuedRecoveryCode").textContent = code;
    $("recoveryDone").textContent = afterRecovery ? "Continue to analytics" : "Done";
    if (afterRecovery) {
      loginView.hidden = true;
      passkeyStep.hidden = true;
      setRecoveryMode(false);
    }
    recoveryResult.hidden = false;
    syncSecurityButtons();
    $("recoveryResultTitle").focus();
  }

  async function refreshSecurityStatus() {
    var version = securityVersion;
    try {
      var response = await post("/api/admin/security", { action: "status" });
      if (!response.ok || version !== securityVersion || dashView.hidden) return;
      var status = await response.json();
      if (version !== securityVersion || dashView.hidden || !Number.isInteger(status.passkeyCount) || !Number.isInteger(status.maxPasskeys)) return;
      atPasskeyLimit = status.passkeyCount >= status.maxPasskeys;
      var count = status.passkeyCount === 1 ? "1 passkey registered." : status.passkeyCount + " passkeys registered.";
      $("securitySummary").textContent = atPasskeyLimit
        ? count + " This account has reached its passkey limit."
        : count + " Add a backup on a second device or security key.";
      rotateRecoveryCode.textContent = status.hasRecoveryCode ? "Replace recovery code" : "Generate recovery code";
      syncSecurityButtons();
    } catch {
      // Keep the security actions available if the status request fails.
    }
  }

  async function securityError(response) {
    var result = await response.json().catch(function () { return {}; });
    if (response.status === 429) return "Too many attempts. Please wait before trying again.";
    if (result.error === "passkey_limit") return "This account has reached its passkey limit.";
    if (result.error === "conflict") return "Your account changed during this step. Start again.";
    return "This security change couldn’t be verified. Start again or sign back in.";
  }

  function sessionTime(value) {
    var date = new Date(value || NaN);
    return Number.isFinite(date.getTime()) ? sessionTimestamp.format(date) : "Time unavailable";
  }

  function setSessionMessage(id, text, info) {
    var message = $(id);
    message.textContent = text || "";
    message.classList.toggle("is-info", Boolean(info));
  }

  function syncSessionButtons() {
    refreshSessions.disabled = sessionListBusy;
    sessionButtons.forEach(function (button) {
      button.disabled = sessionListBusy || securityBusy || Boolean(securityStage) || !recoveryResult.hidden;
    });
    confirmEndSession.disabled = cancelEndSession.disabled = sessionDialogBusy;
  }

  function resetSessionActivity() {
    sessionActivityVersion++;
    sessionListBusy = false;
    if (sessionDialog.open) sessionDialog.close();
    sessionButtons = [];
    $("activeAnalyticsSessions").replaceChildren();
    $("analyticsSignInHistory").replaceChildren();
    $("emptyAnalyticsSessions").hidden = true;
    $("emptyAnalyticsHistory").hidden = true;
    $("signInHistoryPeriod").textContent = "Times are shown in Nassau time.";
    setSessionMessage("sessionActivityStatus");
    syncSessionButtons();
  }

  function renderSessionRecord(record, active) {
    var row = document.createElement("li");
    row.className = "ad-session-row";
    var details = document.createElement("div");
    var account = document.createElement("strong");
    account.textContent = record.email;
    var device = document.createElement("p");
    device.textContent = record.device || "Unknown device";
    var activity = document.createElement("p");
    var methods = { passkey: "Passkey", enrollment: "Passkey setup", recovery: "Account recovery" };
    activity.textContent = [methods[record.method] || "Sign-in", sessionTime(record.issuedAt)].join(" · ");
    details.append(account, device, activity);
    row.append(details);
    if (active && record.expiresAt) {
      var expires = document.createElement("p");
      expires.textContent = "Expires " + sessionTime(record.expiresAt);
      details.append(expires);
    }
    if (active && record.current) {
      var current = document.createElement("p");
      current.className = "ad-session-current";
      current.textContent = "Current session";
      details.append(current);
    } else if (active && record.id) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "ad-btn ad-btn-danger";
      button.textContent = "End session";
      button.setAttribute("aria-label", "End session for " + record.email + " on " + device.textContent + ", " + sessionTime(record.issuedAt));
      button.addEventListener("click", function () { askToEndSession(record, button); });
      sessionButtons.push(button);
      row.append(button);
    }
    return row;
  }

  async function loadSessionActivity(notice) {
    if (dashView.hidden) return;
    var version = ++sessionActivityVersion;
    sessionListBusy = true;
    syncSessionButtons();
    setSessionMessage("sessionActivityStatus", "Loading session activity…", true);
    try {
      var response = await post("/api/admin/sessions", { action: "list" });
      if (version !== sessionActivityVersion || dashView.hidden) return;
      if (response.status === 401 || response.status === 403) {
        show("login");
        setMsg("Your analytics session ended. Sign in to continue.");
        return;
      }
      if (!response.ok) throw new Error("Session activity unavailable");
      var activity = await response.json();
      if (version !== sessionActivityVersion || dashView.hidden) return;
      if (!Array.isArray(activity.active) || !Array.isArray(activity.history)) {
        throw new Error("Session activity unavailable");
      }
      sessionButtons = [];
      $("activeAnalyticsSessions").replaceChildren(...activity.active.map(function (entry) {
        return renderSessionRecord(entry, true);
      }));
      $("analyticsSignInHistory").replaceChildren(...activity.history.map(function (entry) {
        return renderSessionRecord(entry, false);
      }));
      $("emptyAnalyticsSessions").hidden = activity.active.length > 0;
      $("emptyAnalyticsHistory").hidden = activity.history.length > 0;
      var historyDays = Number.isInteger(activity.historyDays) && activity.historyDays > 0 ? activity.historyDays : 30;
      $("signInHistoryPeriod").textContent = "Up to " + historyDays + " days of sign-ins · Nassau time";
      setSessionMessage("sessionActivityStatus", notice, true);
    } catch {
      if (version === sessionActivityVersion) setSessionMessage("sessionActivityStatus", "Couldn’t load session activity. Select Refresh to try again.");
    } finally {
      if (version === sessionActivityVersion) {
        sessionListBusy = false;
        syncSessionButtons();
      }
    }
  }

  function askToEndSession(record, button) {
    if (dashView.hidden || sessionDialog.open || button.disabled) return;
    selectedSession = { record: record, button: button };
    $("endSessionAccount").textContent = record.email + " · " + (record.device || "Unknown device") + " · " + sessionTime(record.issuedAt);
    setSessionMessage("endSessionStatus", "This signs out that browser from Meridian Analytics.", true);
    sessionDialog.showModal();
  }

  refreshSessions.addEventListener("click", function () { loadSessionActivity(); });
  cancelEndSession.addEventListener("click", function () { sessionDialog.close(); });
  sessionDialog.addEventListener("cancel", function (event) {
    if (sessionDialogBusy) event.preventDefault();
  });
  sessionDialog.addEventListener("close", function () {
    var trigger = selectedSession && selectedSession.button;
    selectedSession = null;
    endSessionChallenge = null;
    sessionDialogBusy = false;
    sessionDialogVersion++;
    confirmEndSession.textContent = "End session";
    $("endSessionAccount").textContent = "";
    setSessionMessage("endSessionStatus");
    syncSessionButtons();
    if (!dashView.hidden) (trigger?.isConnected ? trigger : $("analyticsSessionsTitle")).focus();
  });

  confirmEndSession.addEventListener("click", async function () {
    if (!selectedSession || sessionDialogBusy) return;
    var version = sessionDialogVersion;
    var target = selectedSession.record.id;
    var challenge = endSessionChallenge;
    var verifying = Boolean(challenge);
    sessionDialogBusy = true;
    syncSessionButtons();
    setSessionMessage("endSessionStatus", verifying ? "Follow the passkey prompt on your device." : "Checking this session…", true);
    try {
      var response;
      if (verifying) {
        var credential;
        try {
          credential = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: challenge.options });
        } catch {
          if (version === sessionDialogVersion) setSessionMessage("endSessionStatus", "The passkey prompt didn’t finish. Verify again or cancel.");
          return;
        }
        if (version !== sessionDialogVersion || !sessionDialog.open) return;
        response = await post("/api/admin/mfa", { challengeId: challenge.challengeId, credential: credential });
      } else {
        response = await post("/api/admin/sessions", { action: "revoke", id: target });
      }
      var result = await response.json().catch(function () { return {}; });
      if (version !== sessionDialogVersion || !sessionDialog.open) return;
      if (response.status === 404) {
        selectedSession.button = null;
        sessionDialog.close();
        await loadSessionActivity("That session has already ended.");
        return;
      }
      if (!response.ok) {
        endSessionChallenge = null;
        confirmEndSession.textContent = "End session";
        var message = response.status === 429 ? "Too many attempts. Wait a moment and try again."
          : "Couldn’t end the session. Start again or sign back in.";
        setSessionMessage("endSessionStatus", message);
        return;
      }
      if (result.ok) {
        selectedSession.button = null;
        sessionDialog.close();
        await loadSessionActivity("Session ended.");
        return;
      }
      if (!verifying && isChallenge(result, "authenticate")) {
        endSessionChallenge = result;
        confirmEndSession.textContent = "Verify passkey";
        setSessionMessage("endSessionStatus", "Verify your passkey to end this session.", true);
        return;
      }
      setSessionMessage("endSessionStatus", "Couldn’t confirm that the session ended.");
    } catch {
      if (version === sessionDialogVersion) setSessionMessage("endSessionStatus", "Couldn’t confirm that the session ended. Refresh the list before retrying.");
    } finally {
      if (version === sessionDialogVersion) {
        sessionDialogBusy = false;
        syncSessionButtons();
        if (endSessionChallenge) confirmEndSession.focus();
      }
    }
  });

  function fmt(n) { return Number(n).toLocaleString("en-US"); }

  function shortDate(iso) {
    var p = iso.split("-");
    return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  }

  function niceMax(v) {
    if (v <= 4) return 4;
    var pow = Math.pow(10, Math.floor(Math.log10(v)));
    var n = v / pow;
    var step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return step * pow;
  }

  var NS = "http://www.w3.org/2000/svg";
  function svgEl(name, attrs, text) {
    var el = document.createElementNS(NS, name);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    if (text != null) el.textContent = text;
    return el;
  }

  function drawChart(list) {
    var box = $("chart");
    box.textContent = "";
    var W = 800, H = 260, L = 44, R = 8, T = 10, B = 28;
    var plotW = W - L - R, plotH = H - T - B;
    var max = niceMax(Math.max.apply(null, list.map(function (d) { return d.views; }).concat([1])));
    var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Daily page views and visitors" });

    [0, 0.5, 1].forEach(function (f) {
      var y = T + plotH - plotH * f;
      svg.appendChild(svgEl("line", { x1: L, x2: W - R, y1: y, y2: y, stroke: "rgba(255,255,255,0.07)", "stroke-width": 1 }));
      svg.appendChild(svgEl("text", { x: L - 8, y: y + 4, "text-anchor": "end" }, fmt(Math.round(max * f))));
    });

    var slot = plotW / list.length;
    var bw = Math.max(2, Math.min(34, slot * 0.7));
    list.forEach(function (d, i) {
      var cx = L + slot * i + slot / 2;
      var hv = (d.views / max) * plotH, hu = (d.visitors / max) * plotH;
      var tip = shortDate(d.date) + ": " + fmt(d.views) + " views, " + fmt(d.visitors) + " visitors";
      var g = svgEl("g", {});
      g.appendChild(svgEl("title", {}, tip));
      g.appendChild(svgEl("rect", { x: cx - bw / 2, y: T + plotH - hv, width: bw, height: Math.max(hv, d.views ? 1 : 0), rx: 3, fill: "#8b6bff" }));
      g.appendChild(svgEl("rect", { x: cx - bw / 4, y: T + plotH - hu, width: bw / 2, height: Math.max(hu, d.visitors ? 1 : 0), rx: 2, fill: "#1fe0b0" }));
      g.appendChild(svgEl("rect", { x: cx - slot / 2, y: T, width: slot, height: plotH, fill: "transparent" }));
      svg.appendChild(g);
    });

    var idx = list.length > 2 ? [0, Math.floor((list.length - 1) / 2), list.length - 1] : list.map(function (_, i) { return i; });
    idx.forEach(function (i) {
      var cx = L + slot * i + slot / 2;
      var anchor = i === 0 ? "start" : i === list.length - 1 ? "end" : "middle";
      var x = i === 0 ? L : i === list.length - 1 ? W - R : cx;
      svg.appendChild(svgEl("text", { x: x, y: H - 6, "text-anchor": anchor }, shortDate(list[i].date)));
    });
    box.appendChild(svg);
  }

  var regionNames = null;
  try { regionNames = new Intl.DisplayNames(["en"], { type: "region" }); } catch (e) {}
  function countryName(code) {
    if (!code || code === "??") return "Unknown";
    try { return (regionNames && regionNames.of(code)) || code; } catch (e) { return code; }
  }
  var deviceNames = { mobile: "Phone", tablet: "Tablet", desktop: "Desktop", unknown: "Unknown" };

  function fillList(id, items, label) {
    var ul = $(id);
    ul.textContent = "";
    if (!items.length) {
      var li = document.createElement("li");
      var p = document.createElement("p");
      p.className = "ad-none";
      p.textContent = "Nothing yet.";
      li.appendChild(p);
      ul.appendChild(li);
      return;
    }
    var max = items[0].v || 1;
    items.forEach(function (it) {
      var li = document.createElement("li");
      li.className = "ad-row";
      li.style.setProperty("--pct", Math.max(4, Math.round((it.v / max) * 100)) + "%");
      var a = document.createElement("span");
      a.textContent = label(it.k);
      var b = document.createElement("span");
      b.textContent = fmt(it.v);
      li.appendChild(a);
      li.appendChild(b);
      ul.appendChild(li);
    });
  }

  function renderLeads(leads, collectionEnabled) {
    const counts = collectionEnabled === false ? undefined : leads;
    function displayCount(id, count) {
      $(id).textContent = Number.isSafeInteger(count) && count >= 0 ? fmt(count) : "—";
    }

    displayCount("kContactForms", counts?.contactForms);
    displayCount("kDemoRequests", counts?.demoRequests);
    displayCount("kBookedCalls", counts?.bookedCalls);
    $("leadBookingStatus").hidden = leads?.bookedCalls !== null;
    if (collectionEnabled === false) {
      $("leadCountNote").textContent = "Lead collection is turned off.";
    } else {
      $("leadCountNote").textContent = Number.isSafeInteger(counts?.contactForms) && Number.isSafeInteger(counts?.demoRequests)
        ? "Counts start when tracking is enabled. Demo requests are included in completed contact forms."
        : "Lead counts are unavailable.";
    }
  }

  function render(d) {
    renderLeads(d.leads, d.leadCollectionEnabled);
    $("kViews").textContent = fmt(d.totals.views);
    $("kVisitors").textContent = fmt(d.totals.visitors);
    $("kRatio").textContent = d.totals.visitors ? (d.totals.views / d.totals.visitors).toFixed(1) : "0";
    $("empty").hidden = d.totals.views > 0;
    drawChart(d.days);
    fillList("lPages", d.pages, function (k) { return k; });
    fillList("lRefs", d.referrers, function (k) { return k; });
    fillList("lCountries", d.countries, countryName);
    fillList("lDevices", d.devices, function (k) { return deviceNames[k] || k; });
    $("updated").textContent = "Updated " + new Date(d.generatedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }

  function load() {
    if (logoutBtn.disabled) return;
    var version = ++loadVersion;
    return fetch("/api/admin/stats?days=" + days, { credentials: "same-origin", cache: "no-store" })
      .then(function (r) {
        if (version !== loadVersion) return null;
        if (r.status === 401 || r.status === 403) { show("login"); return null; }
        if (!r.ok) throw new Error("status " + r.status);
        return r.json();
      })
      .then(function (d) { if (d && version === loadVersion) { render(d); show("dash"); } })
      .catch(function () {
        if (version !== loadVersion) return;
        show("login");
        setMsg("Couldn't load the analytics. Please try again in a moment.");
      });
  }

  loginForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    if (loginBtn.disabled) return;
    if (!window.SimpleWebAuthnBrowser?.browserSupportsWebAuthn()) {
      $("password").value = "";
      setMsg("Passkeys require a supported browser. Open this page in your device’s browser and try again.");
      return;
    }
    loginBtn.disabled = true;
    recoveryToggle.disabled = true;
    loadVersion++;
    setMsg("Checking your account…", true);
    try {
      var details = { email: $("email").value.trim(), password: $("password").value };
      if (recoveryMode) details.recoveryCode = $("recoveryCode").value.trim();
      var pending = post("/api/admin/login", details);
      $("password").value = "";
      $("recoveryCode").value = "";
      details.password = "";
      if (recoveryMode) details.recoveryCode = "";
      var response = await pending;
      if ([400, 401, 403].includes(response.status)) {
        var result = await response.json().catch(function () { return {}; });
        setMsg(result.error === "recovery_invalid"
          ? "That recovery code couldn’t be verified. Check the code and enter your password again."
          : "Sign-in couldn’t be verified. Check your Meridian Deck details and analytics access.");
        return;
      }
      if (response.status === 429) {
        setMsg("Too many attempts. Please wait before trying again.");
        return;
      }
      if (!response.ok) {
        setMsg("Analytics sign-in is temporarily unavailable. Please try again.");
        return;
      }
      var challenge = await response.json();
      if (!isChallenge(challenge, "register") && (recoveryMode || !isChallenge(challenge, "authenticate"))) {
        setMsg("Analytics sign-in is temporarily unavailable. Please try again.");
        return;
      }
      showPasskey(challenge);
    } catch {
      setMsg("Couldn’t reach the server. Check your connection and try again.");
    } finally {
      loginBtn.disabled = false;
      recoveryToggle.disabled = false;
    }
  });

  recoveryToggle.addEventListener("click", function () {
    setRecoveryMode(!recoveryMode);
    setMsg("");
    (recoveryMode ? $("recoveryCode") : $("email")).focus();
  });

  passkeyBtn.addEventListener("click", async function () {
    if (!passkeyChallenge || passkeyBtn.disabled) return;
    var challenge = passkeyChallenge;
    var passkeys = window.SimpleWebAuthnBrowser;
    passkeyBtn.disabled = true;
    cancelPasskey.disabled = true;
    setMsg("Follow the passkey prompt on your device.", true);
    try {
      var credential;
      try {
        credential = challenge.mode === "register"
          ? await passkeys.startRegistration({ optionsJSON: challenge.options })
          : await passkeys.startAuthentication({ optionsJSON: challenge.options });
      } catch {
        setMsg("The passkey step didn’t finish. Try again or go back to sign-in.");
        return;
      }
      var response = await post("/api/admin/mfa", { challengeId: challenge.challengeId, credential: credential });
      if (!response.ok) {
        showCredentials();
        setMsg("The passkey couldn’t be verified. Please sign in and try again.");
        return;
      }
      passkeyChallenge = null;
      setMsg("");
      var result = await response.json();
      if (typeof result.recoveryCode === "string" && result.recoveryCode) {
        showRecoveryResult(result.recoveryCode, true);
      } else {
        setRecoveryMode(false);
        await load();
      }
    } catch {
      showCredentials();
      setMsg("Couldn’t confirm sign-in. Check your connection and try again.");
    } finally {
      passkeyBtn.disabled = false;
      cancelPasskey.disabled = false;
    }
  });

  cancelPasskey.addEventListener("click", function () {
    showCredentials();
    setMsg("");
  });

  async function beginSecurityAction(event) {
    if (securityBusy || securityStage || !recoveryResult.hidden || dashView.hidden) return;
    var action = event.currentTarget.dataset.action;
    var version = ++securityVersion;
    securityBusy = true;
    syncSecurityButtons();
    setSecurityMsg("Preparing verification…", true);
    try {
      var response = await post("/api/admin/security", { action: action });
      if (version !== securityVersion) return;
      if (!response.ok) {
        var message = await securityError(response);
        if (version === securityVersion) endSecurityStep(message);
        return;
      }
      var challenge = await response.json();
      if (version !== securityVersion) return;
      if (!isChallenge(challenge, "authenticate")) {
        endSecurityStep("Account security is temporarily unavailable. Please try again.");
        return;
      }
      showSecurityStep(action, challenge);
    } catch {
      if (version === securityVersion) endSecurityStep("Couldn’t reach the server. Please try again.");
    } finally {
      if (version === securityVersion) {
        securityBusy = false;
        syncSecurityButtons();
        if (securityStage) securityPasskeyBtn.focus();
      }
    }
  }

  addBackupPasskey.addEventListener("click", beginSecurityAction);
  rotateRecoveryCode.addEventListener("click", beginSecurityAction);
  cancelSecurityStep.addEventListener("click", function () {
    var action = securityStage?.action;
    endSecurityStep();
    (action === "add-passkey" && !addBackupPasskey.disabled ? addBackupPasskey : rotateRecoveryCode).focus();
  });

  securityPasskeyBtn.addEventListener("click", async function () {
    if (!securityStage || securityBusy) return;
    var stage = securityStage, version = securityVersion;
    securityBusy = true;
    syncSecurityButtons();
    setSecurityMsg("Follow the passkey prompt on your device.", true);
    try {
      var credential;
      try {
        var passkeys = window.SimpleWebAuthnBrowser;
        credential = stage.challenge.mode === "register"
          ? await passkeys.startRegistration({ optionsJSON: stage.challenge.options })
          : await passkeys.startAuthentication({ optionsJSON: stage.challenge.options });
      } catch {
        if (version === securityVersion) setSecurityMsg("The passkey prompt didn’t finish. Try again or cancel.");
        return;
      }
      if (version !== securityVersion) return;
      var response = await post("/api/admin/mfa", { challengeId: stage.challenge.challengeId, credential: credential });
      if (version !== securityVersion) return;
      if (!response.ok) {
        var message = await securityError(response);
        if (version === securityVersion) endSecurityStep(message);
        refreshSecurityStatus();
        return;
      }
      var result = await response.json();
      if (version !== securityVersion) return;
      if (stage.action === "add-passkey" && stage.challenge.mode === "authenticate" && isChallenge(result, "register")) {
        showSecurityStep(stage.action, result);
        return;
      }
      if (typeof result.recoveryCode === "string" && result.recoveryCode) {
        endSecurityStep("Recovery code updated.", true);
        showRecoveryResult(result.recoveryCode, false);
      } else if (stage.action === "add-passkey" && stage.challenge.mode === "register" && result.ok) {
        endSecurityStep("Backup passkey added.", true);
        addBackupPasskey.focus();
      } else {
        endSecurityStep("The security change couldn’t be confirmed. Please try again.");
      }
      refreshSecurityStatus();
    } catch {
      if (version === securityVersion) endSecurityStep("Couldn’t confirm the security change. Please try again.");
    } finally {
      if (version === securityVersion) {
        securityBusy = false;
        syncSecurityButtons();
        if (securityStage) securityPasskeyBtn.focus();
      }
    }
  });

  $("recoveryDone").addEventListener("click", function () {
    var afterRecovery = recoveryReceiptFromLogin;
    clearRecoveryResult();
    if (afterRecovery) {
      boot.hidden = false;
      load();
    } else {
      rotateRecoveryCode.focus();
    }
  });
  window.addEventListener("pagehide", function () {
    $("recoveryCode").value = "";
    clearRecoveryResult();
    resetSessionActivity();
  });
  window.addEventListener("pageshow", function (event) {
    if (!event.persisted) return;
    if (!dashView.hidden) loadSessionActivity();
    else if (loginView.hidden) load();
  });

  logoutBtn.addEventListener("click", function () {
    logoutBtn.disabled = true;
    clearRecoveryResult();
    endSecurityStep();
    loadVersion++;
    fetch("/api/admin/logout", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}" })
      .then(function (r) {
        if (!r.ok) throw new Error("Logout unconfirmed");
        setMsg("");
        show("login");
      }).catch(function () {
        $("updated").setAttribute("role", "status");
        $("updated").textContent = "Couldn't confirm sign-out. Please try again.";
      }).finally(function () { logoutBtn.disabled = false; });
  });

  [].forEach.call(document.querySelectorAll(".ad-chip"), function (chip) {
    chip.addEventListener("click", function () {
      days = parseInt(chip.getAttribute("data-days"), 10);
      [].forEach.call(document.querySelectorAll(".ad-chip"), function (c) { c.classList.toggle("is-on", c === chip); });
      load();
    });
  });

  var ignore = $("ignoreMe");
  try { ignore.checked = localStorage.getItem("mh_ignore") === "1"; } catch (e) {}
  ignore.addEventListener("change", function () {
    try {
      if (ignore.checked) localStorage.setItem("mh_ignore", "1");
      else localStorage.removeItem("mh_ignore");
    } catch (e) {}
  });

  load();
})();
