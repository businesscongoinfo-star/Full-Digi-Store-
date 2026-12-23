/* Full Digi Store — customer dashboard v2 (bank-grade + account management) */
(function () {
  "use strict";

  if (!FDS.requireAuth("app.html")) return;

  var CUR_LABELS = {
    XAF: "FCFA", NGN: "₦", GHS: "GH₵", KES: "KSh", ZAR: "R",
    USD: "$", CAD: "CA$", EUR: "€", GBP: "£", XOF: "FCFA", BIF: "FBu", RWF: "FRw"
  };

  var state = {
    card: null, revealed: false, user: null, profile: null,
    kyc: null, settings: null, topupAmount: 5000, topupCurrency: "XAF",
    firstTopup: true
  };

  var $ = function (id) { return document.getElementById(id); };
  function L(fr, en) { return FDS.getLang() === "fr" ? fr : en; }
  function msg(el, text, kind) {
    if (!text) { el.hidden = true; el.textContent = ""; return; }
    el.hidden = false;
    el.textContent = text;
    el.className = "form-msg " + kind;
  }
  function num(v, min, max) {
    return Number(v).toLocaleString(FDS.getLang() === "fr" ? "fr-FR" : "en-US",
      { minimumFractionDigits: min, maximumFractionDigits: max });
  }
  function fmtMoney(minor) { return num(minor / 100, 2, 2); }
  function fmtLocal(minor) { return num(minor / 100, 0, 2); }
  function fmtDate(iso) {
    return new Date(iso).toLocaleDateString(FDS.getLang() === "fr" ? "fr-FR" : "en-US",
      { day: "2-digit", month: "short", year: "numeric" });
  }
  function rpc(name, body) {
    return FDS.api("/api/rest/rpc/" + name, { method: "POST", body: JSON.stringify(body || {}) });
  }
  function oneOf(arr) { return Array.isArray(arr) ? arr[0] : arr; }

  function fx() {
    return (state.settings && state.settings.fx_rates) || { XAF: 600, USD: 1 };
  }
  function fees() {
    return (state.settings && state.settings.fees) || { fx_markup_pct: 0, card_fee_xaf: 3500 };
  }
  function label(cur) { return CUR_LABELS[cur] || cur; }

  /* ---------- settings ---------- */
  function loadSettings() {
    return FDS.api("/api/rest/settings?select=key,value").then(function (r) {
      var map = {};
      if (r.ok && Array.isArray(r.body)) {
        r.body.forEach(function (row) { map[row.key] = row.value; });
      }
      state.settings = map;
      renderCurrencySelect();
      renderConvert();
      renderBalance();
    });
  }

  function renderCurrencySelect() {
    var sel = $("topup-currency");
    var keys = Object.keys(fx()).sort(function (a, b) {
      var order = ["XAF", "XOF", "BIF", "NGN", "GHS", "KES", "ZAR", "RWF", "USD", "CAD", "EUR", "GBP"];
      var ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    sel.innerHTML = "";
    keys.forEach(function (k) {
      var o = document.createElement("option");
      o.value = k;
      o.textContent = (k === "XAF" || k === "XOF" ? "FCFA (" + k + ")" : label(k) + " (" + k + ")");
      if (k === state.topupCurrency) o.selected = true;
      sel.appendChild(o);
    });
    if (!keys.some(function (k) { return k === state.topupCurrency; })) {
      state.topupCurrency = keys[0] || "XAF";
    }
    renderChips();
  }

  function renderChips() {
    document.querySelectorAll(".amt-chip").forEach(function (chip) {
      var amt = parseInt(chip.getAttribute("data-amount"), 10);
      chip.textContent = fmtLocal(amt * 100) + " " + label(state.topupCurrency);
    });
  }

  /* ---------- user & profile ---------- */
  function loadUser() {
    var s = FDS.Session.get();
    state.user = (s && s.user) || null;
    if (!state.user) {
      return FDS.api("/api/auth/user").then(function (r) {
        if (r.ok && r.body) {
          state.user = r.body;
          s.user = r.body;
          FDS.Session.set(s);
        }
      });
    }
    return Promise.resolve();
  }

  function loadProfile() {
    var uid = state.user && state.user.id;
    if (!uid) return Promise.resolve();
    return FDS.api("/api/rest/profiles?id=eq." + uid + "&select=*&limit=1").then(function (r) {
      state.profile = (r.ok && r.body && r.body[0]) || null;
      if (state.profile && (state.profile.role === "admin" || state.profile.role === "super_admin")) {
        var link = $("admin-link");
        if (link) link.hidden = false;
      }
      fillProfileForm();
    });
  }

  function fillProfileForm() {
    if (!state.profile) return;
    $("pf-name").value = state.profile.full_name || "";
    $("pf-country").value = state.profile.country || "";
    $("pf-phone").value = state.profile.phone || "";
  }

  function renderUser() {
    var meta = (state.user && state.user.user_metadata) || {};
    var name = (state.profile && state.profile.full_name) ||
      meta.full_name || (state.user && state.user.email) || "…";
    var email = (state.profile && state.profile.email) || (state.user && state.user.email) || "";
    $("user-name").textContent = name;
    $("welcome-name").textContent = name.split(" ")[0] + " !";
    $("user-email").textContent = email;
    $("user-avatar").textContent = (name || "?").trim().charAt(0).toUpperCase();
  }

  /* ---------- card ---------- */
  function maskPan(pan) {
    return "•••• •••• •••• " + pan.replace(/\s/g, "").slice(-4);
  }

  function renderCard() {
    var card = state.card;
    $("no-card").hidden = !!card;
    $("has-card").hidden = !card;
    $("card-status").hidden = !card;
    if (!card) return;

    $("card-pan").textContent = state.revealed ? card.pan : maskPan(card.pan);
    $("card-exp").textContent = String(card.exp_month).padStart(2, "0") + "/" + String(card.exp_year).slice(-2);

    var st = card.status;
    var stEl = $("card-status");
    stEl.className = "status status-" + st;
    stEl.textContent =
      st === "active" ? L("Active", "Active") :
      st === "frozen" ? L("Gelée", "Frozen") :
      st === "pending_kyc" ? L("En attente KYC", "Pending KYC") :
      st === "blocked" ? L("Bloquée", "Blocked") : st;

    var reveal = $("card-cvv");
    reveal.hidden = !state.revealed;
    if (state.revealed) reveal.innerHTML = "CVV: <strong>" + card.cvv + "</strong>";
    $("reveal-btn").textContent = state.revealed ? L("Masquer les détails", "Hide details") : L("Afficher les détails", "Show details");

    var fz = $("freeze-btn");
    fz.textContent = st === "active" ? L("Geler", "Freeze") : L("Dégeler", "Unfreeze");
    fz.disabled = st === "blocked" || st === "pending_kyc";
  }

  /* ---------- balance (always USD + local equivalent) ---------- */
  function renderBalance() {
    var minor = state.card ? state.card.balance_minor : 0;
    $("balance-amount").textContent = fmtMoney(minor);
    var xafRate = fx().XAF;
    if (xafRate) {
      $("balance-approx").textContent =
        "≈ " + fmtLocal(Math.round(minor / 100 * xafRate)) + " FCFA" +
        L(" (taux du jour : " + xafRate + ")", " (today's rate: " + xafRate + ")");
    }
  }

  /* ---------- top-up conversion ---------- */
  function creditedMinor(amountLocalMinor, cur) {
    var rate = fx()[cur];
    if (!rate) return null;
    var markup = Number(fees().fx_markup_pct || 0);
    var comm = Number(fees().topup_commission_pct || 0);
    return Math.round((amountLocalMinor / 100) / (rate * (1 + markup / 100)) * 100 * (1 - comm / 100));
  }

  function feeMinor(cur) {
    if (!fees().card_fee_enabled || !state.firstTopup) return 0;
    var rate = fx()[cur];
    if (!rate) return 0;
    var markup = Number(fees().fx_markup_pct || 0);
    return Math.round(Number(fees().card_fee_xaf || 0) / (rate * (1 + markup / 100)) * 100);
  }

  function renderConvert() {
    var cur = state.topupCurrency;
    var amt = state.topupAmount;
    var rate = fx()[cur];
    var markup = Number(fees().fx_markup_pct || 0);
    var comm = Number(fees().topup_commission_pct || 0);
    var credited = creditedMinor(amt * 100, cur);
    if (credited === null) {
      $("convert-line").textContent = L("Devise non configurée.", "Currency not configured.");
      return;
    }
    var parts = [];
    parts.push("<strong>" + fmtLocal(amt * 100) + " " + label(cur) + "</strong> → <strong>" +
      fmtMoney(credited) + " USD</strong> " + L("crédités", "credited"));
    var det = [L("taux ", "rate ") + rate, L("marge ", "margin ") + markup + "%"];
    if (comm > 0) det.push(L("commission ", "commission ") + comm + "%");
    parts.push(L("· ", "· ") + det.join(L(" · ", " · ")));
    var fee = feeMinor(cur);
    if (fee > 0) {
      parts.push('<span class="fee-note">' +
        L(" − " + fmtMoney(fee) + " USD de frais d'émission (1re recharge)",
          " − " + fmtMoney(fee) + " USD issuance fee (first top-up)") + "</span>");
    }
    $("convert-line").innerHTML = parts.join("");
  }

  /* ---------- load data ---------- */
  function loadCard() {
    return FDS.api("/api/rest/cards?select=*&limit=1").then(function (r) {
      if (r.ok) state.card = (r.body && r.body[0]) || null;
      renderCard();
      renderBalance();
    });
  }

  function txKindLabel(t) {
    return t.kind === "topup" ? L("Approvisionnement", "Top-up")
      : t.kind === "payment" ? L("Paiement", "Payment")
      : t.kind === "refund" ? L("Remboursement", "Refund")
      : t.kind === "adjustment" ? L("Ajustement", "Adjustment")
      : t.kind === "withdrawal" ? L("Retrait", "Withdrawal")
      : L("Frais", "Fee");
  }

  function loadTx() {
    return FDS.api("/api/rest/card_transactions?select=*&order=created_at.desc&limit=30").then(function (r) {
      var rows = (r.ok && r.body) || [];
      state.firstTopup = !rows.some(function (t) { return t.kind === "topup"; });
      var tbody = $("tx-body");
      tbody.innerHTML = "";
      if (!rows.length) {
        $("tx-table").hidden = true;
        $("tx-empty").hidden = false;
        return;
      }
      $("tx-table").hidden = false;
      $("tx-empty").hidden = true;
      rows.forEach(function (t) {
        var tr = document.createElement("tr");
        var isNeg = t.amount_minor < 0;
        var detail = t.merchant || "—";
        if (t.amount_local_minor && t.local_currency) {
          detail = fmtLocal(t.amount_local_minor) + " " + label(t.local_currency) +
            " @ " + t.fx_rate + " · " + (t.merchant || "—");
        }
        var sign = t.amount_minor >= 0 ? "+" : "−";
        tr.innerHTML =
          '<td><span class="tx-kind"><span class="tx-dot' + (isNeg ? " pay" : "") + '"></span>' +
            txKindLabel(t) + "</span></td>" +
          "<td>" + detail + "</td>" +
          '<td class="tx-date">' + fmtDate(t.created_at) + "</td>" +
          '<td class="tx-amount ' + (t.amount_minor >= 0 ? "pos" : "neg") + '">' +
          sign + " " + fmtMoney(Math.abs(t.amount_minor)) + " USD</td>";
        tbody.appendChild(tr);
      });
    });
  }

  /* ---------- KYC ---------- */
  function renderKyc() {
    var k = state.kyc;
    $("kyc-form").hidden = !!k;
    $("kyc-done").hidden = !k;
    $("kyc-status").hidden = !k;
    if (!k) return;
    var st = k.status;
    $("kyc-status").className = "status status-" + st;
    $("kyc-status").textContent =
      st === "pending" ? L("En attente", "Pending") :
      st === "approved" ? L("Approuvé", "Approved") : L("Rejeté", "Rejected");
    $("kyc-done-sub").textContent = L(
      "Statut : " + (st === "pending" ? "en attente de vérification" : st === "approved" ? "approuvé" : "rejeté"),
      "Status: " + (st === "pending" ? "pending review" : st === "approved" ? "approved" : "rejected")
    );
  }

  function loadKyc() {
    return FDS.api("/api/rest/kyc_submissions?select=*&order=submitted_at.desc&limit=1").then(function (r) {
      if (r.ok) state.kyc = (r.body && r.body[0]) || null;
      renderKyc();
    });
  }

  /* ---------- actions ---------- */
  $("create-card-btn").addEventListener("click", function () {
    var btn = this;
    btn.disabled = true;
    msg($("create-card-msg"), "");
    rpc("create_demo_card").then(function (r) {
      btn.disabled = false;
      if (r.ok) {
        state.card = oneOf(r.body);
        state.revealed = false;
        renderCard();
        renderBalance();
        loadTx();
      } else {
        msg($("create-card-msg"), FDS.authErrorBody(r.body, L("Erreur lors de la création.", "Card creation failed.")), "err");
      }
    }).catch(function () {
      btn.disabled = false;
      msg($("create-card-msg"), L("Erreur réseau.", "Network error."), "err");
    });
  });

  $("reveal-btn").addEventListener("click", function () {
    state.revealed = !state.revealed;
    renderCard();
  });

  $("freeze-btn").addEventListener("click", function () {
    if (!state.card) return;
    var next = state.card.status === "active" ? "frozen" : "active";
    rpc("set_card_status", { p_status: next }).then(function (r) {
      if (r.ok) {
        state.card = oneOf(r.body);
        renderCard();
      }
    });
  });

  document.querySelectorAll(".amt-chip").forEach(function (chip) {
    chip.addEventListener("click", function () {
      document.querySelectorAll(".amt-chip").forEach(function (c) { c.classList.remove("active"); });
      chip.classList.add("active");
      state.topupAmount = parseInt(chip.getAttribute("data-amount"), 10);
      renderConvert();
    });
  });

  $("topup-currency").addEventListener("change", function () {
    state.topupCurrency = this.value;
    renderChips();
    renderConvert();
  });

  $("topup-form").addEventListener("submit", function (e) {
    e.preventDefault();
    msg($("topup-ok"), "");
    msg($("topup-err"), "");
    if (!state.card) {
      return msg($("topup-err"), L("Créez d'abord votre carte.", "Create your card first."), "err");
    }
    var btn = $("topup-btn");
    btn.disabled = true;
    var method = $("topup-method").value;
    var cur = state.topupCurrency;
    var amountLocalMinor = state.topupAmount * 100;
    var expected = creditedMinor(amountLocalMinor, cur);
    var fee = feeMinor(cur);
    var net = Math.max(expected - fee, 0);

    rpc("topup_card", {
      p_amount_local_minor: amountLocalMinor,
      p_currency_local: cur,
      p_method: method
    }).then(function (r) {
      btn.disabled = false;
      if (r.ok) {
        state.card = oneOf(r.body);
        state.firstTopup = false;
        renderBalance();
        renderCard();
        renderConvert();
        var text = L(
          "Dépôt accepté : " + fmtLocal(amountLocalMinor) + " " + label(cur) +
          " → " + fmtMoney(net) + " USD crédités" +
          (fee > 0 ? " (frais d'émission " + fmtMoney(fee) + " USD déduits)" : "") + ".",
          "Deposit accepted: " + fmtLocal(amountLocalMinor) + " " + label(cur) +
          " → " + fmtMoney(net) + " USD credited" +
          (fee > 0 ? " (issuance fee " + fmtMoney(fee) + " USD deducted)" : "") + ".");
        msg($("topup-ok"), text, "ok");
        loadTx();
      } else {
        msg($("topup-err"), FDS.authErrorBody(r.body, L("Dépôt refusé.", "Deposit refused.")), "err");
      }
    }).catch(function () {
      btn.disabled = false;
      msg($("topup-err"), L("Erreur réseau.", "Network error."), "err");
    });
  });

  $("kyc-form").addEventListener("submit", function (e) {
    e.preventDefault();
    msg($("kyc-err"), "");
    var name = $("kyc-name").value.trim();
    var number = $("kyc-number").value.trim();
    var docType = $("kyc-doctype").value;
    var uid = state.user && state.user.id;
    if (!name || !number) {
      return msg($("kyc-err"), L("Veuillez remplir tous les champs.", "Please fill in all fields."), "err");
    }
    if (!uid) {
      return msg($("kyc-err"), L("Session expirée — reconnectez-vous.", "Session expired — sign in again."), "err");
    }
    var btn = $("kyc-btn");
    btn.disabled = true;
    FDS.api("/api/rest/kyc_submissions", {
      method: "POST",
      headers: { "Prefer": "return=representation" },
      body: JSON.stringify({
        user_id: uid,
        doc_type: docType,
        doc_number: number,
        full_name: name,
        status: "pending"
      })
    }).then(function (r) {
      btn.disabled = false;
      if (r.ok) {
        state.kyc = oneOf(r.body);
        renderKyc();
      } else {
        msg($("kyc-err"), FDS.authErrorBody(r.body, L("Envoi impossible.", "Submission failed.")), "err");
      }
    }).catch(function () {
      btn.disabled = false;
      msg($("kyc-err"), L("Erreur réseau.", "Network error."), "err");
    });
  });

  /* ---------- profile ---------- */
  $("profile-form").addEventListener("submit", function (e) {
    e.preventDefault();
    msg($("pf-ok"), ""); msg($("pf-err"), "");
    var uid = state.user && state.user.id;
    if (!uid) return msg($("pf-err"), L("Session expirée.", "Session expired."), "err");
    var btn = $("pf-btn");
    btn.disabled = true;
    FDS.api("/api/rest/profiles?id=eq." + uid, {
      method: "PATCH",
      body: JSON.stringify({
        full_name: $("pf-name").value.trim(),
        country: $("pf-country").value.trim(),
        phone: $("pf-phone").value.trim(),
        updated_at: new Date().toISOString()
      })
    }).then(function (r) {
      btn.disabled = false;
      if (r.ok) {
        return FDS.api("/api/rest/profiles?id=eq." + uid + "&select=*&limit=1").then(function (rr) {
          state.profile = (rr.ok && rr.body && rr.body[0]) || state.profile;
          renderUser();
          msg($("pf-ok"), L("Profil enregistré.", "Profile saved."), "ok");
        });
      }
      msg($("pf-err"), FDS.authErrorBody(r.body, L("Enregistrement impossible.", "Save failed.")), "err");
    }).catch(function () {
      btn.disabled = false;
      msg($("pf-err"), L("Erreur réseau.", "Network error."), "err");
    });
  });

  /* ---------- password ---------- */
  $("password-form").addEventListener("submit", function (e) {
    e.preventDefault();
    msg($("pw-ok"), ""); msg($("pw-err"), "");
    var p1 = $("pw-new").value, p2 = $("pw-confirm").value;
    if (!p1 || p1.length < 6) {
      return msg($("pw-err"), L("6 caractères minimum.", "At least 6 characters."), "err");
    }
    if (p1 !== p2) {
      return msg($("pw-err"), L("Les mots de passe ne correspondent pas.", "Passwords do not match."), "err");
    }
    var btn = $("pw-btn");
    btn.disabled = true;
    FDS.api("/api/auth/user", { method: "PUT", body: JSON.stringify({ password: p1 }) })
      .then(function (r) {
        btn.disabled = false;
        if (r.ok) {
          $("pw-new").value = ""; $("pw-confirm").value = "";
          msg($("pw-ok"), L("Mot de passe changé.", "Password changed."), "ok");
        } else {
          msg($("pw-err"), FDS.authErrorBody(r.body, L("Changement impossible.", "Change failed.")), "err");
        }
      }).catch(function () {
        btn.disabled = false;
        msg($("pw-err"), L("Erreur réseau.", "Network error."), "err");
      });
  });

  /* ---------- real deposit (Monerails) ---------- */
  var ISO_MAP = {
    "congo": "CG", "congo-brazzaville": "CG", "république du congo": "CG", "republique du congo": "CG",
    "rdc": "CD", "rd congo": "CD", "congo-kinshasa": "CD", "rd congo": "CD",
    "cameroun": "CM", "cameroon": "CM", "côte d'ivoire": "CI", "cote d'ivoire": "CI",
    "sénégal": "SN", "senegal": "SN", "gabon": "GA", "mali": "ML",
    "burkina faso": "BF", "bénin": "BJ", "benin": "BJ", "togo": "TG", "niger": "NE",
    "guinée": "GN", "guinee": "GN", "kenya": "KE", "tanzanie": "TZ", "tanzania": "TZ",
    "ouganda": "UG", "rwanda": "RW", "ghana": "GH", "nigeria": "NG", "nigéria": "NG",
    "afrique du sud": "ZA", "south africa": "ZA", "zambie": "ZM", "zimbabwe": "ZW",
    "mozambique": "MZ", "madagascar": "MG", "burundi": "BI", "malawi": "MW",
    "namibie": "NA", "botswana": "BW", "maurice": "MU"
  };
  function isoFor(country) {
    var c = String(country || "").trim().toLowerCase();
    if (!c) return "";
    if (/^[a-z]{2}$/.test(c)) return c.toUpperCase();
    return ISO_MAP[c] || "";
  }

  var rd = { amount: 5000, pollTimer: null, collectionId: null, stopTimer: null };

  function loadPayGate() {
    return FDS.api("/api/pay/status").then(function (r) {
      var s = (r.ok && r.body) || {};
      var configured = !!s.configured;
      var pill = $("rd-status-pill");
      $("rd-offline").hidden = configured;
      $("rd-form").hidden = !configured;
      if (pill) {
        pill.className = "status status-" + (configured ? "active" : "pending");
        pill.textContent = configured ? L("Prêt", "Ready") : L("À activer", "To enable");
      }
    }).catch(function () {});
  }

  document.querySelectorAll(".rd-chip").forEach(function (chip) {
    chip.addEventListener("click", function () {
      document.querySelectorAll(".rd-chip").forEach(function (c) { c.classList.remove("active"); });
      chip.classList.add("active");
      rd.amount = parseInt(chip.getAttribute("data-amount"), 10);
    });
  });

  function rdStop(success) {
    if (rd.pollTimer) { clearInterval(rd.pollTimer); rd.pollTimer = null; }
    if (rd.stopTimer) { clearTimeout(rd.stopTimer); rd.stopTimer = null; }
    if (success !== false) $("rd-btn").disabled = false;
  }

  function rdPoll() {
    if (!rd.collectionId) return;
    FDS.api("/api/pay/collection?id=" + encodeURIComponent(rd.collectionId)).then(function (r) {
      if (!r.ok || !r.body) return;
      var s = r.body;
      if (s.status === "succeeded") {
        rdStop();
        $("rd-wait").hidden = true;
        msg($("rd-ok"), s.credited
          ? L("✅ Dépôt validé ! Solde crédité automatiquement.",
              "✅ Deposit validated! Balance credited automatically.")
          : L("✅ Paiement reçu — crédit en cours, recharge dans un instant.",
              "✅ Payment received — credit in progress, refresh in a moment."), "ok");
        loadCard(); loadTx();
      } else if (s.status === "failed" || s.status === "expired") {
        rdStop();
        $("rd-wait").hidden = true;
        msg($("rd-err"), L(
          "Paiement " + (s.status === "failed" ? "échoué" : "expiré") +
          (s.failure_message ? " — " + s.failure_message : "") + ".",
          "Payment " + s.status + (s.failure_message ? " — " + s.failure_message : "") + "."), "err");
      } else {
        var na = s.next_action;
        $("rd-next").textContent = na && (na.message || na.ussd_code)
          ? (na.message || "") + (na.ussd_code ? " · " + na.ussd_code : "")
          : "";
      }
    }).catch(function () {});
  }

  $("rd-form").addEventListener("submit", function (e) {
    e.preventDefault();
    msg($("rd-ok"), ""); msg($("rd-err"), "");
    var phone = $("rd-phone").value.replace(/[^\d+]/g, "");
    if (phone.replace(/\D/g, "").length < 6) {
      return msg($("rd-err"),
        L("Entre un numéro Mobile Money valide.", "Enter a valid mobile money number."), "err");
    }
    var btn = $("rd-btn");
    btn.disabled = true;
    FDS.api("/api/pay/collection", {
      method: "POST",
      body: JSON.stringify({
        amount: rd.amount,
        currency: "XAF",
        phone: phone,
        operator: $("rd-operator").value,
        country_iso: isoFor(state.profile && state.profile.country)
      })
    }).then(function (r) {
      if (r.ok && r.body && r.body.id) {
        rd.collectionId = r.body.id;
        $("rd-wait").hidden = false;
        var na = r.body.next_action;
        $("rd-next").textContent = na && (na.message || na.ussd_code)
          ? (na.message || "") + (na.ussd_code ? " · " + na.ussd_code : "")
          : "";
        msg($("rd-ok"), L("Demande envoyée sur ton téléphone !",
                          "Payment request sent to your phone!"), "ok");
        if (rd.pollTimer) clearInterval(rd.pollTimer);
        rd.pollTimer = setInterval(rdPoll, 4000);
        rd.stopTimer = setTimeout(function () { rdStop(); $("rd-wait").hidden = true; }, 360000);
        setTimeout(rdPoll, 1500);
      } else if (r.status === 501 || (r.body && r.body.error === "payments_not_configured")) {
        btn.disabled = false;
        loadPayGate();
      } else {
        btn.disabled = false;
        msg($("rd-err"), FDS.authErrorBody(r.body, L("Envoi impossible.", "Send failed.")), "err");
      }
    }).catch(function () {
      btn.disabled = false;
      msg($("rd-err"), L("Erreur réseau.", "Network error."), "err");
    });
  });

  /* ---------- withdrawal ---------- */
  function loadWithdrawals() {
    if (!FDS.Session.get()) return Promise.resolve();
    return FDS.api("/api/rest/withdrawals?select=*&order=created_at.desc&limit=10").then(function (r) {
      var rows = (r.ok && r.body) || [];
      var wrap = $("wd-list");
      if (!wrap) return;
      if (!rows.length) { wrap.innerHTML = ""; return; }
      wrap.innerHTML = rows.map(function (w) {
        var st = w.status;
        var pill = st === "pending" ? L("En attente", "Pending")
          : st === "approved" ? L("Approuvé", "Approved") : L("Refusé", "Refused");
        var cls = st === "pending" ? "pending" : st === "approved" ? "active" : "rejected";
        var d = new Date(w.created_at).toLocaleDateString(
          FDS.getLang() === "fr" ? "fr-FR" : "en-US",
          { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
        return '<div class="wd-item">' +
          "<div><strong>" + money(w.amount_minor) + " USD</strong>" +
          "<small>" + esc(w.operator) + " · " + esc(w.phone) + " · " + d + "</small></div>" +
          '<span class="status status-' + cls + '">' + pill + "</span></div>";
      }).join("");
    }).catch(function () {});
  }

  $("wd-form").addEventListener("submit", function (e) {
    e.preventDefault();
    msg($("wd-ok"), ""); msg($("wd-err"), "");
    var usd = parseFloat($("wd-amount").value);
    var phone = $("wd-phone").value.replace(/[^\d+]/g, "");
    if (isNaN(usd) || usd < 1) {
      return msg($("wd-err"), L("Montant minimum : 1 $.", "Minimum amount: $1."), "err");
    }
    if (phone.replace(/\D/g, "").length < 6) {
      return msg($("wd-err"), L("Numéro invalide.", "Invalid number."), "err");
    }
    var btn = $("wd-btn");
    btn.disabled = true;
    rpc("request_withdrawal", {
      p_amount_minor: Math.round(usd * 100),
      p_phone: phone,
      p_operator: $("wd-operator").value
    }).then(function (r) {
      btn.disabled = false;
      if (r.ok) {
        msg($("wd-ok"), L(
          "✅ Demande enregistrée — fonds bloqués en attente de l'administrateur.",
          "✅ Request recorded — funds held pending admin review."), "ok");
        $("wd-amount").value = ""; $("wd-phone").value = "";
        loadWithdrawals();
        loadCard();
      } else {
        msg($("wd-err"), FDS.authErrorBody(r.body, L("Demande refusée.", "Request refused.")), "err");
      }
    }).catch(function () {
      btn.disabled = false;
      msg($("wd-err"), L("Erreur réseau.", "Network error."), "err");
    });
  });

  /* ---------- misc ---------- */
  $("logout-btn").addEventListener("click", function () { FDS.logout(); });

  document.addEventListener("fds:lang", function () {
    renderUser();
    renderCard();
    renderBalance();
    renderKyc();
    renderChips();
    renderConvert();
    loadTx();
  });

  /* ---------- boot ---------- */
  loadUser().then(function () {
    renderUser();
    return Promise.all([loadProfile(), loadSettings(), loadCard(), loadTx(), loadKyc(), loadPayGate(), loadWithdrawals()]);
  }).then(function () {
    renderUser();
    renderConvert();
  });
})();
