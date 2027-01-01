(function () {
  var $ = function (id) { return document.getElementById(id); };
  var loginView = $("login"), dashView = $("dash"), boot = $("boot"), logoutBtn = $("logout");
  var loginForm = $("loginForm"), loginBtn = $("loginBtn"), passkeyStep = $("passkeyStep");
  var passkeyBtn = $("passkeyBtn"), cancelPasskey = $("cancelPasskey");
  var days = 7, loadVersion = 0;
  var passkeyChallenge = null;

  function show(which) {
    boot.hidden = true;
    loginView.hidden = which !== "login";
    dashView.hidden = which !== "dash";
    logoutBtn.hidden = which !== "dash";
    document.title = (which === "dash" ? "Analytics" : "Analytics sign-in") + " | Meridian AI Solutions";
    if (which === "login") {
      ["kViews", "kVisitors", "kRatio", "chart", "lPages", "lRefs", "lCountries", "lDevices", "updated"].forEach(function (id) {
        $(id).replaceChildren();
      });
      showCredentials();
    }
  }

  function showCredentials() {
    passkeyChallenge = null;
    passkeyStep.hidden = true;
    loginForm.hidden = false;
    $("password").value = "";
    $("email").focus();
  }

  function showPasskey(challenge) {
    passkeyChallenge = challenge;
    var registering = challenge.mode === "register";
    $("passkeyHelp").textContent = registering
      ? "Create your analytics passkey with your device’s screen lock or a security key."
      : "Use the passkey you set up for analytics. Your device may ask for your screen lock or security key.";
    passkeyBtn.textContent = registering ? "Create passkey" : "Verify passkey";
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

  function render(d) {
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
    loadVersion++;
    setMsg("Checking your account…", true);
    try {
      var pending = post("/api/admin/login", { email: $("email").value.trim(), password: $("password").value });
      $("password").value = "";
      var response = await pending;
      if (response.status === 401 || response.status === 403) {
        setMsg("Sign-in couldn’t be verified. Check your Meridian Deck details and analytics access.");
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
      if (!challenge?.challengeId || !challenge.options || !["register", "authenticate"].includes(challenge.mode)) {
        setMsg("Analytics sign-in is temporarily unavailable. Please try again.");
        return;
      }
      showPasskey(challenge);
    } catch {
      setMsg("Couldn’t reach the server. Check your connection and try again.");
    } finally {
      loginBtn.disabled = false;
    }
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
      await load();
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

  logoutBtn.addEventListener("click", function () {
    logoutBtn.disabled = true;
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
