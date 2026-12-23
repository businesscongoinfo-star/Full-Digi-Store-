/* Full Digi Store — administration console v2 (manual control of everything) */
(function () {
  "use strict";

  if (!FDS.requireAuth("app.html")) return;

  var CUR_LABELS = {
    XAF: "FCFA", NGN: "₦", GHS: "GH₵", KES: "KSh", ZAR: "R",
    USD: "$", CAD: "CA$", EUR: "€", GBP: "£", XOF: "FCFA", BIF: "FBu", RWF: "FRw"
  };

  var state = {
    me: null, profiles: [], cards: [], tx: [], kyc: [], waitlist: [],
    fx: {}, fees: {}
  };
  var $ = function (id) { return document.getElementById(id); };
  function L(fr, en) { return FDS.getLang() === "fr" ? fr : en; }
  function isSuper() { return state.me && state.me.role === "super_admin"; }
  function num(v, min, max) {
    return Number(v).toLocaleString(FDS.getLang() === "fr" ? "fr-FR" : "en-US",
      { minimumFractionDigits: min, maximumFractionDigits: max });
  }
  function money(minor) { return num(minor / 100, 2, 2) + " $"; }
  function dateFR(iso) {
    return new Date(iso).toLocaleDateString(FDS.getLang() === "fr" ? "fr-FR" : "en-US",
      { day: "2-digit", month: "short", year: "numeric" });
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function label(cur) { return CUR_LABELS[cur] || cur; }
  function rpc(name, body) {
    return FDS.api("/api/rest/rpc/" + name, { method: "POST", body: JSON.stringify(body || {}) });
  }
  function oneOf(a) { return Array.isArray(a) ? a[0] : a; }

  /* ---------- profile guard ---------- */
  function loadProfile() {
    var s = FDS.Session.get();
    var uid = s && s.user && s.user.id;
    if (!uid) {
      return FDS.api("/api/auth/user").then(function (r) {
        if (r.ok && r.body) {
          uid = r.body.id;
          s.user = r.body;
          FDS.Session.set(s);
        }
      });
    }
    return Promise.resolve();
  }

  function loadMyProfile() {
    var s = FDS.Session.get();
    var uid = s && s.user && s.user.id;
    if (!uid) return Promise.resolve(null);
    return FDS.api("/api/rest/profiles?id=eq." + uid + "&select=*&limit=1").then(function (r) {
      return (r.ok && r.body && r.body[0]) || null;
    });
  }

  /* ---------- loaders ---------- */
  function loadAll() {
    return Promise.all([
      FDS.api("/api/rest/profiles?select=*&order=created_at.asc"),
      FDS.api("/api/rest/cards?select=*&order=created_at.asc"),
      FDS.api("/api/rest/card_transactions?select=*&order=created_at.desc&limit=300"),
      FDS.api("/api/rest/kyc_submissions?select=*&order=submitted_at.desc"),
      FDS.api("/api/rest/waitlist?select=*&order=created_at.desc"),
      FDS.api("/api/rest/settings?select=key,value")
    ]).then(function (rs) {
      state.profiles = (rs[0].ok && rs[0].body) || [];
      state.cards = (rs[1].ok && rs[1].body) || [];
      state.tx = (rs[2].ok && rs[2].body) || [];
      state.kyc = (rs[3].ok && rs[3].body) || [];
      state.waitlist = (rs[4].ok && rs[4].body) || [];
      var map = {};
      ((rs[5].ok && rs[5].body) || []).forEach(function (row) { map[row.key] = row.value; });
      state.fx = map.fx_rates || {};
      state.fees = map.fees || {};
    });
  }

  function renderAll() {
    renderKpis(); renderUsers(); renderKyc(); renderTx();
    renderSettings(); renderWaitlist(); renderAdjustUsers();
    renderTeam(); renderPayStatus();
    renderStoreAdmin(); renderWithdrawalsAdmin();
  }

  /* ---------- KPIs ---------- */
  function renderKpis() {
    $("kpi-users").textContent = state.profiles.length;
    $("kpi-cards").textContent = state.cards.length;
    var totalBalance = state.cards.reduce(function (s, c) { return s + (c.balance_minor || 0); }, 0);
    $("kpi-balance").textContent = money(totalBalance);
    var deposits = state.tx.reduce(function (s, t) {
      return s + (t.kind === "topup" ? (t.amount_minor || 0) : 0);
    }, 0);
    $("kpi-deposits").textContent = money(deposits);
    $("kpi-kyc").textContent = state.kyc.filter(function (k) { return k.status === "pending"; }).length;
    $("kpi-waitlist").textContent = state.waitlist.length;
  }

  /* ---------- users ---------- */
  function renderUsers() {
    var tbody = $("users-body");
    tbody.innerHTML = "";
    $("users-empty").hidden = state.profiles.length > 0;

    var cardsBy = {}, kycBy = {};
    state.cards.forEach(function (c) { if (!cardsBy[c.user_id]) cardsBy[c.user_id] = c; });
    state.kyc.forEach(function (k) {
      if (!kycBy[k.user_id] || k.status === "pending") kycBy[k.user_id] = k;
    });

    state.profiles.forEach(function (p) {
      var card = cardsBy[p.id];
      var kyc = kycBy[p.id];
      var tr = document.createElement("tr");
      var kycPill = !kyc ? '<span class="status status-pending">' + L("Aucun", "None") + "</span>"
        : '<span class="status status-' + kyc.status + '">' +
          (kyc.status === "pending" ? L("En attente", "Pending") :
           kyc.status === "approved" ? L("Approuvé", "Approved") : L("Rejeté", "Rejected")) + "</span>";

      var roleCell;
      if (isSuper() && state.me.id !== p.id) {
        roleCell =
          '<select class="role-select" data-uid="' + p.id + '">' +
            ['user', 'admin', 'super_admin'].map(function (r) {
              var lbl = r === "user" ? L("Client", "Customer") : r === "admin" ? "ADMIN" : "SUPER ADMIN";
              return '<option value="' + r + '"' + (p.role === r ? " selected" : "") + ">" + lbl + "</option>";
            }).join("") +
          "</select>";
      } else {
        roleCell = '<span class="role-pill ' + (p.role !== "user" ? "role-admin" : "") + '">' +
          (p.role === "super_admin" ? "SUPER ADMIN" : p.role === "admin" ? "ADMIN" : L("Client", "Customer")) +
          "</span>";
      }

      var actions = card
        ? '<button class="btn btn-ghost btn-sm btn-adjust" data-uid="' + p.id + '">' +
            L("Ajuster", "Adjust") + "</button>"
        : "—";

      tr.innerHTML =
        "<td><strong>" + esc(p.full_name || "—") + "</strong>" +
          '<span class="cell-sub">' + esc(p.email || "") + "</span></td>" +
        "<td>" + esc(p.country || "—") + "</td>" +
        "<td>" + roleCell + "</td>" +
        "<td>" + (card ? esc(card.last4) + " · " + esc(card.status) : "—") + "</td>" +
        "<td><strong>" + (card ? money(card.balance_minor) : "0.00 $") + "</strong></td>" +
        "<td>" + kycPill + "</td>" +
        '<td class="tx-date">' + actions + "</td>";
      tbody.appendChild(tr);
    });

    // role change (super admin only)
    tbody.querySelectorAll(".role-select").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var uid = sel.getAttribute("data-uid");
        var newRole = sel.value;
        if (!confirm(L("Changer le rôle de cet utilisateur en ", "Change this user's role to ") +
            newRole + " ?")) {
          renderUsers();
          return;
        }
        rpc("set_user_role", { p_user_id: uid, p_role: newRole }).then(function (r) {
          if (r.ok) return loadAll().then(function () { renderKpis(); renderUsers(); });
          alert(FDS.authErrorBody(r.body, L("Changement impossible.", "Change failed.")));
          renderUsers();
        });
      });
    });

    // quick jump to adjustment tab
    tbody.querySelectorAll(".btn-adjust").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var uid = btn.getAttribute("data-uid");
        selectTab("adjust");
        var sel = $("adj-user");
        if (sel) sel.value = uid;
        $("adj-amount").focus();
      });
    });
  }

  /* ---------- KYC ---------- */
  function renderKyc() {
    var wrap = $("kyc-list");
    wrap.innerHTML = "";
    if (!state.kyc.length) {
      wrap.innerHTML = '<div class="empty-state">' + L("Aucun dossier pour le moment.", "No files yet.") + "</div>";
      return;
    }
    var order = { pending: 0, rejected: 1, approved: 2 };
    var rows = state.kyc.slice().sort(function (a, b) {
      return (order[a.status] - order[b.status]) || (new Date(b.submitted_at) - new Date(a.submitted_at));
    });
    rows.forEach(function (k) {
      var p = state.profiles.find(function (x) { return x.id === k.user_id; }) || {};
      var docLabel = k.doc_type === "passport" ? L("Passeport", "Passport")
        : k.doc_type === "driver_license" ? L("Permis de conduire", "Driver's license")
        : L("Carte d'identité", "National ID");
      var item = document.createElement("div");
      item.className = "kyc-item " + (k.status === "approved" ? "is-approved" : k.status === "rejected" ? "is-rejected" : "");
      var statusPill = '<span class="status status-' + k.status + '">' +
        (k.status === "pending" ? L("En attente", "Pending") :
         k.status === "approved" ? L("Approuvé", "Approved") : L("Rejeté", "Rejected")) + "</span>";
      item.innerHTML =
        '<div class="kyc-info">' +
          "<strong>" + esc(k.full_name) + " — " + docLabel + " · " + esc(k.doc_number) + "</strong>" +
          "<small>" + esc(p.email || "") + " · " + esc(p.country || "") + " · " + dateFR(k.submitted_at) + "</small>" +
        "</div>" +
        '<div class="kyc-actions">' + statusPill +
          (k.status === "pending"
            ? '<button class="btn-approve" data-id="' + k.id + '" data-status="approved">' + L("Approuver", "Approve") + "</button>" +
              '<button class="btn-reject" data-id="' + k.id + '" data-status="rejected">' + L("Rejeter", "Reject") + "</button>"
            : "") +
        "</div>";
      wrap.appendChild(item);
    });
    wrap.querySelectorAll(".btn-approve, .btn-reject").forEach(function (btn) {
      btn.addEventListener("click", function () {
        btn.disabled = true;
        var id = btn.getAttribute("data-id");
        var status = btn.getAttribute("data-status");
        FDS.api("/api/rest/kyc_submissions?id=eq." + id, {
          method: "PATCH",
          body: JSON.stringify({ status: status, reviewed_at: new Date().toISOString() })
        }).then(function (r) {
          if (r.ok) return loadAll().then(renderAll);
          btn.disabled = false;
          alert(FDS.authErrorBody(r.body, L("Action impossible.", "Action failed.")));
        });
      });
    });
  }

  /* ---------- adjustments ---------- */
  function renderAdjustUsers() {
    var sel = $("adj-user");
    if (!sel) return;
    var prev = sel.value;
    sel.innerHTML = "";
    state.profiles.forEach(function (p) {
      var card = state.cards.find(function (c) { return c.user_id === p.id; });
      var o = document.createElement("option");
      o.value = p.id;
      o.textContent = (p.full_name || "—") + " — " + (p.email || "") +
        (card ? " (" + money(card.balance_minor) + ")" : L(" [pas de carte]", " [no card]"));
      sel.appendChild(o);
    });
    if (prev) sel.value = prev;
  }

  function submitAdjustment() {
    var ok = $("adj-ok"), err = $("adj-err");
    ok.hidden = true; err.hidden = true;
    var uid = $("adj-user").value;
    var usd = parseFloat($("adj-amount").value);
    var note = $("adj-note").value.trim() || L("Ajustement manuel", "Manual adjustment");
    if (!uid || isNaN(usd) || usd === 0) {
      err.hidden = false; err.className = "form-msg err";
      err.textContent = L("Choisissez un client et un montant non nul.",
        "Pick a customer and a non-zero amount.");
      return;
    }
    var minor = Math.round(usd * 100);
    var btn = $("adj-submit");
    btn.disabled = true;
    rpc("admin_adjust_balance", { p_user_id: uid, p_amount_minor: minor, p_note: note })
      .then(function (r) {
        btn.disabled = false;
        if (r.ok) {
          var card = oneOf(r.body);
          ok.hidden = false; ok.className = "form-msg ok";
          ok.textContent = L(
            "Effectué. Nouveau solde : " + money(card.balance_minor),
            "Done. New balance: " + money(card.balance_minor));
          $("adj-amount").value = "";
          $("adj-note").value = "";
          loadAll().then(renderAll);
        } else {
          err.hidden = false; err.className = "form-msg err";
          err.textContent = FDS.authErrorBody(r.body, L("Ajustement refusé.", "Adjustment refused."));
        }
      }).catch(function () {
        btn.disabled = false;
        err.hidden = false; err.className = "form-msg err";
        err.textContent = L("Erreur réseau.", "Network error.");
      });
  }

  /* ---------- transactions ---------- */
  function txKindLabel(t) {
    return t.kind === "topup" ? L("Approvisionnement", "Top-up")
      : t.kind === "payment" ? L("Paiement", "Payment")
      : t.kind === "refund" ? L("Remboursement", "Refund")
      : t.kind === "adjustment" ? L("Ajustement", "Adjustment")
      : L("Frais", "Fee");
  }

  function renderTx() {
    var tbody = $("tx-admin-body");
    tbody.innerHTML = "";
    $("tx-admin-empty").hidden = state.tx.length > 0;
    state.tx.forEach(function (t) {
      var p = state.profiles.find(function (x) { return x.id === t.user_id; }) || {};
      var detail = "—";
      if (t.amount_local_minor && t.local_currency) {
        detail = num(t.amount_local_minor / 100, 0, 2) + " " + label(t.local_currency) +
          ' <span class="cell-sub">@ ' + t.fx_rate + (t.merchant ? " · " + esc(t.merchant) : "") + "</span>";
      } else if (t.merchant) {
        detail = esc(t.merchant);
      }
      var tr = document.createElement("tr");
      tr.innerHTML =
        "<td>" + esc(p.full_name || "—") + '<span class="cell-sub">' + esc(p.email || "") + "</span></td>" +
        '<td><span class="tx-kind"><span class="tx-dot' + (t.amount_minor >= 0 ? "" : " pay") + '"></span>' +
          txKindLabel(t) + "</span></td>" +
        "<td>" + detail + "</td>" +
        '<td class="tx-amount ' + (t.amount_minor >= 0 ? "pos" : "neg") + '">' +
          (t.amount_minor >= 0 ? "+" : "−") + " " + money(Math.abs(t.amount_minor)) + "</td>" +
        '<td class="tx-date">' + dateFR(t.created_at) + "</td>";
      tbody.appendChild(tr);
    });
  }

  /* ---------- settings ---------- */
  function renderSettings() {
    var grid = $("fx-grid");
    grid.innerHTML = "";
    Object.keys(state.fx).sort(function (a, b) {
      var order = ["XAF", "XOF", "BIF", "NGN", "GHS", "KES", "ZAR", "RWF", "USD", "CAD", "EUR", "GBP"];
      var ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    }).forEach(function (cur) {
      var div = document.createElement("div");
      div.className = "setting-field fx-field";
      div.innerHTML =
        '<label for="fx-' + cur + '">' + esc(label(cur)) + " (" + cur + ") — " +
          L("pour 1 USD", "per 1 USD") + "</label>" +
        '<div class="fx-input-row">' +
          '<input type="number" id="fx-' + cur + '" data-fx="' + cur + '" min="0" step="0.0001" value="' +
            state.fx[cur] + '">' +
          (cur !== "USD" && isSuper()
            ? '<button type="button" class="fx-remove" data-fx-remove="' + cur + '" title="Supprimer">×</button>'
            : "") +
        "</div>";
      grid.appendChild(div);
    });
    grid.querySelectorAll("[data-fx-remove]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var cur = btn.getAttribute("data-fx-remove");
        if (!confirm(L("Retirer la devise ", "Remove currency ") + cur + " ?")) return;
        delete state.fx[cur];
        renderSettings();
        // auto-save removal
        saveSettings(true);
      });
    });

    $("fee-markup").value = state.fees.fx_markup_pct != null ? state.fees.fx_markup_pct : 0;
    $("fee-card").value = state.fees.card_fee_xaf != null ? state.fees.card_fee_xaf : 3500;
    $("fee-topup").value = state.fees.topup_commission_pct != null ? state.fees.topup_commission_pct : 0;
    $("fee-card-enabled").checked = !!state.fees.card_fee_enabled;
  }

  function saveSettings(quiet) {
    var ok = $("settings-ok"), err = $("settings-err");
    ok.hidden = true; err.hidden = true;
    if (!quiet) { ok.hidden = true; err.hidden = true; }

    var newFx = {};
    var bad = false;
    document.querySelectorAll("[data-fx]").forEach(function (inp) {
      var v = parseFloat(inp.value);
      if (isNaN(v) || v <= 0) bad = true;
      newFx[inp.getAttribute("data-fx")] = v;
    });
    if (!Object.keys(newFx).USD) newFx.USD = 1;
    if (bad) {
      err.hidden = false; err.className = "form-msg err";
      err.textContent = L("Tous les taux doivent être des nombres positifs.",
        "All rates must be positive numbers.");
      return;
    }
    var newFees = {
      fx_markup_pct: parseFloat($("fee-markup").value) || 0,
      card_fee_xaf: parseFloat($("fee-card").value) || 0,
      topup_commission_pct: parseFloat($("fee-topup").value) || 0,
      card_fee_enabled: $("fee-card-enabled").checked
    };

    var btn = $("save-settings");
    btn.disabled = true;
    Promise.all([
      FDS.api("/api/rest/settings?key=eq.fx_rates", {
        method: "PATCH",
        body: JSON.stringify({ value: newFx, updated_at: new Date().toISOString() })
      }),
      FDS.api("/api/rest/settings?key=eq.fees", {
        method: "PATCH",
        body: JSON.stringify({ value: newFees, updated_at: new Date().toISOString() })
      })
    ]).then(function (rs) {
      btn.disabled = false;
      if (rs[0].ok && rs[1].ok) {
        state.fx = newFx;
        state.fees = newFees;
        if (!quiet) {
          ok.hidden = false; ok.className = "form-msg ok";
          ok.textContent = L("Paramètres enregistrés — appliqués immédiatement aux conversions.",
            "Settings saved — applied to conversions immediately.");
          setTimeout(function () { ok.hidden = true; }, 4000);
        }
        renderSettings();
      } else {
        err.hidden = false; err.className = "form-msg err";
        err.textContent = FDS.authErrorBody(rs[0].body || rs[1].body,
          L("Enregistrement impossible.", "Save failed."));
      }
    }).catch(function () {
      btn.disabled = false;
      err.hidden = false; err.className = "form-msg err";
      err.textContent = L("Erreur réseau.", "Network error.");
    });
  }

  function addCurrency() {
    var code = prompt(L("Code de la devise (ex. MZN, TZS, MAD…)",
      "Currency code (e.g. MZN, TZS, MAD…)"));
    if (!code) return;
    code = code.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) {
      alert(L("Code invalide — 3 lettres requises.", "Invalid code — 3 letters required."));
      return;
    }
    if (state.fx[code] != null) {
      alert(L("Cette devise existe déjà.", "This currency already exists."));
      return;
    }
    var rate = prompt(L("Combien d'unités " + code + " pour 1 USD ?",
      "How many " + code + " units per 1 USD?"));
    if (rate === null) return;
    var r = parseFloat(String(rate).replace(",", "."));
    if (isNaN(r) || r <= 0) {
      alert(L("Taux invalide.", "Invalid rate."));
      return;
    }
    state.fx[code] = r;
    renderSettings();
    saveSettings(true);
  }

  /* ---------- password ---------- */
  function changePassword() {
    var ok = $("acc-ok"), err = $("acc-err");
    ok.hidden = true; err.hidden = true;
    var p1 = $("acc-pass").value, p2 = $("acc-pass2").value;
    if (!p1 || p1.length < 6) {
      err.hidden = false; err.className = "form-msg err";
      err.textContent = L("6 caractères minimum.", "At least 6 characters.");
      return;
    }
    if (p1 !== p2) {
      err.hidden = false; err.className = "form-msg err";
      err.textContent = L("Les mots de passe ne correspondent pas.", "Passwords do not match.");
      return;
    }
    var btn = $("acc-pass-btn");
    btn.disabled = true;
    FDS.api("/api/auth/user", { method: "PUT", body: JSON.stringify({ password: p1 }) })
      .then(function (r) {
        btn.disabled = false;
        if (r.ok) {
          ok.hidden = false; ok.className = "form-msg ok";
          ok.textContent = L("Mot de passe changé avec succès.", "Password changed successfully.");
          $("acc-pass").value = ""; $("acc-pass2").value = "";
        } else {
          err.hidden = false; err.className = "form-msg err";
          err.textContent = FDS.authErrorBody(r.body, L("Changement impossible.", "Change failed."));
        }
      }).catch(function () {
        btn.disabled = false;
        err.hidden = false; err.className = "form-msg err";
        err.textContent = L("Erreur réseau.", "Network error.");
      });
  }

  /* ---------- CSV exports ---------- */
  function downloadCsv(filename, rows) {
    var csv = rows.map(function (r) {
      return r.map(function (cell) {
        var s = String(cell == null ? "" : cell);
        return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(",");
    }).join("\n");
    var blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function exportUsers() {
    var rows = [[L("Nom", "Name"), "Email", L("Pays", "Country"), "Role",
      L("Carte", "Card"), L("Solde USD", "Balance USD"), "KYC", L("Créé le", "Created")]];
    var cardsBy = {}, kycBy = {};
    state.cards.forEach(function (c) { cardsBy[c.user_id] = c; });
    state.kyc.forEach(function (k) { kycBy[k.user_id] = k; });
    state.profiles.forEach(function (p) {
      var c = cardsBy[p.id], k = kycBy[p.id];
      rows.push([p.full_name, p.email, p.country, p.role,
        c ? c.last4 + " " + c.status : "", c ? (c.balance_minor / 100).toFixed(2) : "0",
        k ? k.status : "", p.created_at || ""]);
    });
    downloadCsv("full-digi-store-users.csv", rows);
  }

  function exportTx() {
    var rows = [[L("Client", "Customer"), "Email", L("Type", "Type"),
      L("Montant USD", "Amount USD"), L("Montant local", "Local amount"), "Devise", "Taux",
      L("Moyen", "Method"), L("Date", "Date")]];
    state.tx.forEach(function (t) {
      var p = state.profiles.find(function (x) { return x.id === t.user_id; }) || {};
      rows.push([p.full_name || "", p.email || "", t.kind,
        (t.amount_minor / 100).toFixed(2),
        t.amount_local_minor ? (t.amount_local_minor / 100).toFixed(2) : "",
        t.local_currency || "", t.fx_rate || "", t.merchant || "", t.created_at]);
    });
    downloadCsv("full-digi-store-transactions.csv", rows);
  }

  function exportWaitlist() {
    var rows = [[L("Nom", "Name"), "Email", L("Pays", "Country"), L("Intérêt", "Interest"), "Lang", L("Date", "Date")]];
    state.waitlist.forEach(function (w) {
      rows.push([w.name, w.email, w.country, w.interest, w.lang, w.created_at]);
    });
    downloadCsv("full-digi-store-waitlist.csv", rows);
  }

  /* ---------- team & access ---------- */
  var ACCESS_MODULES = [
    ["kyc", "Vérifications KYC", "KYC verifications"],
    ["users", "Utilisateurs", "Users"],
    ["adjust", "Ajustements", "Adjustments"],
    ["tx", "Transactions", "Transactions"],
    ["settings", "Taux & commissions", "Rates & commissions"],
    ["payments", "Paiements", "Payments"],
    ["store", "Boutique", "Store"],
    ["withdrawals", "Retraits", "Withdrawals"],
    ["waitlist", "Liste d'attente", "Waitlist"],
    ["team", "Équipe & accès", "Team & access"]
  ];

  function renderTeam() {
    var wrap = $("team-list");
    if (!wrap) return;
    var team = state.profiles.filter(function (p) { return p.role !== "user"; });
    wrap.innerHTML = "";
    if (!team.length) {
      wrap.innerHTML = '<div class="empty-state">' + L("Aucun membre d'équipe.", "No team members.") + "</div>";
      return;
    }
    var canEdit = isSuper();
    team.forEach(function (p) {
      var isSelf = state.me && p.id === state.me.id;
      var acc = (p.access && typeof p.access === "object") ? p.access : {};
      var row = document.createElement("div");
      row.className = "team-row" + (isSelf ? " team-self" : "");
      var boxes = ACCESS_MODULES.map(function (m) {
        var on = acc[m[0]] !== false;
        var editable = canEdit && !isSelf;
        return '<label class="access-item' + (editable ? "" : " ro") + '">' +
          '<input type="checkbox" data-uid="' + p.id + '" data-mod="' + m[0] + '"' +
          (on ? " checked" : "") + (editable ? "" : " disabled") + '>' +
          "<span>" + L(m[1], m[2]) + "</span></label>";
      }).join("");
      row.innerHTML =
        '<div class="team-head">' +
          '<div class="team-id"><span class="team-av">' +
            esc((p.full_name || "?").trim().charAt(0).toUpperCase()) + "</span>" +
            "<div><strong>" + esc(p.full_name || "—") + "</strong>" +
            "<small>" + esc(p.email || "") + "</small></div></div>" +
          '<span class="role-pill ' + (p.role !== "user" ? "role-admin" : "") + '">' +
            (p.role === "super_admin" ? "SUPER ADMIN" : "ADMIN") + "</span>" +
        "</div>" +
        '<div class="access-grid">' + boxes + "</div>" +
        (canEdit && !isSelf
          ? '<div class="team-actions"><button class="btn btn-gold btn-sm team-save" data-uid="' +
            p.id + '">' + L("Enregistrer les accès", "Save access") + "</button></div>"
          : isSelf
            ? '<div class="team-actions"><small class="team-note">' +
              L("Ton propre accès est géré par le super admin.",
                "Your own access is managed by the super admin.") + "</small></div>"
            : "");
      wrap.appendChild(row);
    });
    wrap.querySelectorAll(".team-save").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var uid = btn.getAttribute("data-uid");
        var access = {};
        wrap.querySelectorAll('input[data-uid="' + uid + '"]').forEach(function (cb) {
          access[cb.getAttribute("data-mod")] = cb.checked;
        });
        btn.disabled = true;
        rpc("set_admin_access", { p_user_id: uid, p_access: access }).then(function (r) {
          btn.disabled = false;
          if (r.ok) {
            btn.textContent = L("✓ Enregistré", "✓ Saved");
            setTimeout(function () {
              btn.textContent = L("Enregistrer les accès", "Save access");
            }, 2500);
          } else {
            alert(FDS.authErrorBody(r.body, L("Enregistrement impossible.", "Save failed.")));
          }
        });
      });
    });
  }

  /* ---------- payments (Monerails) ---------- */
  function renderPayStatus() {
    var pill = $("pay-status-pill");
    if (!pill) return Promise.resolve();
    return FDS.api("/api/pay/status").then(function (r) {
      if (!r.ok) {
        pill.className = "status status-rejected";
        pill.textContent = L("Erreur", "Error");
        return;
      }
      var s = r.body || {};
      var ok = !!s.configured;
      pill.className = "status status-" + (ok ? "active" : "pending");
      pill.textContent = ok
        ? (s.mode === "live"
            ? L("Connecté — MODE RÉEL", "Connected — LIVE MODE")
            : L("Connecté — mode test", "Connected — test mode"))
        : L("Non connecté", "Not connected");
      function setVal(id, text, good) {
        var el = $(id);
        if (!el) return;
        el.textContent = text;
        el.className = "pay-val " + (good ? "pay-ok" : "pay-ko");
      }
      setVal("pay-state", ok ? L("Connecté", "Connected") : L("Non connecté", "Not connected"), ok);
      $("pay-mode").textContent = s.mode === "live" ? "LIVE (réel)" : s.mode === "test" ? "TEST" : "—";
      setVal("pay-key", s.key_hint || L("absente", "missing"), !!s.key_hint);
      setVal("pay-whsec", s.webhook_secret_set ? L("configuré", "set") : L("absent", "missing"),
        !!s.webhook_secret_set);
      setVal("pay-svc", s.service_key_set ? L("configurée", "set") : L("absente", "missing"),
        !!s.service_key_set);
      $("pay-url").textContent = s.webhook_url ||
        L("… déploie le site d'abord (Render)", "... deploy the site first (Render)");
      var bal = $("pay-balance");
      if (s.balance) {
        try { bal.textContent = JSON.stringify(s.balance, null, 2); }
        catch (e) { bal.textContent = String(s.balance); }
      } else if (s.balance_error) {
        bal.textContent = L("Erreur : ", "Error: ") + JSON.stringify(s.balance_error);
      } else {
        bal.textContent = "—";
      }
    });
  }

  /* ---------- store: products & orders ---------- */
  var editingProductId = null;

  function resetProductForm() {
    editingProductId = null;
    $("sp-name").value = "";
    $("sp-emoji").value = "🛍️";
    $("sp-cat").value = "";
    if ($("sp-type")) $("sp-type").value = "other";
    $("sp-price").value = "";
    $("sp-desc").value = "";
    $("sp-delivery").value = "";
    $("sp-active").checked = true;
    $("sp-ok").hidden = true;
    $("sp-err").hidden = true;
    $("sp-save").textContent = L("Enregistrer le produit", "Save product");
  }

  function saveProduct() {
    var ok = $("sp-ok"), err = $("sp-err");
    ok.hidden = true; err.hidden = true;
    var name = $("sp-name").value.trim();
    var price = parseFloat($("sp-price").value);
    if (name.length < 2 || isNaN(price) || price <= 0) {
      err.hidden = false; err.className = "form-msg err";
      err.textContent = L("Nom et prix requis (prix > 0).",
        "Name and price required (price > 0).");
      return;
    }
    var body = {
      name: name,
      emoji: $("sp-emoji").value.trim() || "🛍️",
      category: ($("sp-cat").value.trim() || "autres").toLowerCase(),
      type: $("sp-type") ? $("sp-type").value : "other",
      price_minor: Math.round(price * 100),
      description: $("sp-desc").value.trim(),
      delivery: $("sp-delivery").value.trim(),
      active: $("sp-active").checked,
      updated_at: new Date().toISOString()
    };
    var btn = $("sp-save");
    btn.disabled = true;
    var call = editingProductId
      ? FDS.api("/api/rest/products?id=eq." + editingProductId,
                { method: "PATCH", body: JSON.stringify(body) })
      : FDS.api("/api/rest/products",
                { method: "POST", headers: { "Prefer": "return=representation" },
                  body: JSON.stringify(body) });
    call.then(function (r) {
      btn.disabled = false;
      if (r.ok) {
        ok.hidden = false; ok.className = "form-msg ok";
        ok.textContent = editingProductId
          ? L("Produit mis à jour.", "Product updated.")
          : L("Produit créé !", "Product created!");
        setTimeout(function () { ok.hidden = true; }, 3000);
        resetProductForm();
        renderStoreAdmin();
      } else {
        err.hidden = false; err.className = "form-msg err";
        err.textContent = FDS.authErrorBody(r.body,
          L("Enregistrement impossible.", "Save failed."));
      }
    }).catch(function () {
      btn.disabled = false;
      err.hidden = false; err.className = "form-msg err";
      err.textContent = L("Erreur réseau.", "Network error.");
    });
  }

  function renderStoreAdmin() {
    if (!$("store-products")) return;
    FDS.api("/api/rest/products?select=*&order=created_at.desc").then(function (r) {
      var products = (r.ok && r.body) || [];
      var cnt = $("store-count");
      if (cnt) {
        cnt.textContent = products.filter(function (p) { return p.active; }).length +
          L(" visibles / ", " visible / ") + products.length + L(" produits", " products");
      }
      var cats = {};
      products.forEach(function (p) { cats[p.category || "autres"] = true; });
      var dl = $("sp-cats");
      if (dl) {
        dl.innerHTML = Object.keys(cats).sort().map(function (c) {
          return '<option value="' + esc(c) + '"></option>';
        }).join("");
      }
      var wrap = $("store-products");
      wrap.innerHTML = products.length ? "" :
        '<div class="empty-state">' +
        L("Aucun produit — crée le premier ci-dessus.", "No products — create the first one above.") +
        "</div>";
      products.forEach(function (p) {
        var row = document.createElement("div");
        row.className = "team-row" + (p.active ? "" : " team-self");
        row.innerHTML =
          '<div class="team-head"><div class="team-id">' +
            '<span class="team-av" style="background:rgba(245,196,0,.16)">' +
              esc(p.emoji || "🛍") + "</span>" +
            "<div><strong>" + esc(p.name) + "</strong><small>" +
              esc(p.category || "autres") + " · " + money(p.price_minor) +
              (p.active ? "" : " · " + L("masqué", "hidden")) + "</small></div></div>" +
            '<div class="team-actions" style="margin:0;gap:8px">' +
              '<button class="btn btn-ghost btn-sm" data-edit="' + p.id + '">' +
                L("Modifier", "Edit") + "</button>" +
              '<button class="btn btn-ghost btn-sm" data-toggle="' + p.id + '">' +
                (p.active ? L("Masquer", "Hide") : L("Afficher", "Show")) + "</button>" +
            "</div></div>";
        wrap.appendChild(row);
      });
      wrap.querySelectorAll("[data-edit]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var p = products.find(function (x) { return x.id === btn.getAttribute("data-edit"); });
          if (!p) return;
          editingProductId = p.id;
          $("sp-name").value = p.name;
          $("sp-emoji").value = p.emoji || "🛍️";
          $("sp-cat").value = p.category || "";
          if ($("sp-type")) $("sp-type").value = p.type || "other";
          $("sp-price").value = (p.price_minor / 100).toFixed(2);
          $("sp-desc").value = p.description || "";
          $("sp-delivery").value = p.delivery || "";
          $("sp-active").checked = !!p.active;
          $("sp-save").textContent = L("Mettre à jour", "Update");
          $("tab-store").scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });
      wrap.querySelectorAll("[data-toggle]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = btn.getAttribute("data-toggle");
          var p = products.find(function (x) { return x.id === id; });
          if (!p) return;
          FDS.api("/api/rest/products?id=eq." + id, {
            method: "PATCH",
            body: JSON.stringify({ active: !p.active, updated_at: new Date().toISOString() })
          }).then(function () { renderStoreAdmin(); });
        });
      });
      renderStoreOrders();
    });
  }

  function renderStoreOrders() {
    FDS.api("/api/rest/orders?select=*&order=created_at.desc&limit=40").then(function (r) {
      var orders = (r.ok && r.body) || [];
      var tbody = $("store-orders-body");
      if (!tbody) return;
      $("store-orders-empty").hidden = orders.length > 0;
      tbody.innerHTML = "";
      orders.forEach(function (o) {
        var p = state.profiles.find(function (x) { return x.id === o.user_id; }) || {};
        var tr = document.createElement("tr");
        tr.innerHTML =
          "<td>#" + esc(String(o.id).slice(0, 8).toUpperCase()) + "</td>" +
          "<td>" + esc(p.full_name || "—") +
            '<span class="cell-sub">' + esc(p.email || "") + "</span></td>" +
          "<td>" + o.item_count + "</td>" +
          '<td class="tx-amount pos">' + money(o.total_minor) + "</td>" +
          '<td class="tx-date">' + dateFR(o.created_at) + "</td>";
        tbody.appendChild(tr);
      });
    });
  }

  /* ---------- withdrawals (admin review) ---------- */
  function wdAction(id, action) {
    if (action === "reject" &&
        !confirm(L("Rejeter cette demande ? Le solde du client sera remboursé automatiquement.",
                   "Reject this request? The customer's balance will be refunded automatically."))) {
      return;
    }
    rpc("admin_withdrawal_action", { p_id: id, p_action: action }).then(function (r) {
      if (r.ok) renderWithdrawalsAdmin();
      else alert(FDS.authErrorBody(r.body, L("Action impossible.", "Action failed.")));
    });
  }

  function renderWithdrawalsAdmin() {
    if (!$("wd-admin-list")) return;
    FDS.api("/api/rest/withdrawals?select=*&order=created_at.desc&limit=50").then(function (r) {
      var rows = (r.ok && r.body) || [];
      var pending = rows.filter(function (w) { return w.status === "pending"; }).length;
      var cnt = $("wd-admin-count");
      if (cnt) {
        cnt.className = "status status-" + (pending ? "pending" : "active");
        cnt.textContent = pending + L(" en attente", " pending");
      }
      var wrap = $("wd-admin-list");
      wrap.innerHTML = rows.length ? "" :
        '<div class="empty-state">' +
        L("Aucune demande de retrait.", "No withdrawal requests.") + "</div>";
      rows.forEach(function (w) {
        var p = state.profiles.find(function (x) { return x.id === w.user_id; }) || {};
        var pill = w.status === "pending"
          ? '<span class="status status-pending">' + L("En attente", "Pending") + "</span>"
          : w.status === "approved"
            ? '<span class="status status-active">' + L("Approuvé", "Approved") + "</span>"
            : '<span class="status status-rejected">' + L("Refusé", "Refused") + "</span>";
        var row = document.createElement("div");
        row.className = "team-row";
        row.innerHTML =
          '<div class="team-head"><div class="team-id">' +
            '<span class="team-av" style="background:rgba(46,208,124,.18)">$</span>' +
            "<div><strong>" + money(w.amount_minor) + " — " +
              esc(p.full_name || "—") + "</strong><small>" +
              esc(w.operator) + " · " + esc(w.phone) + " · " + dateFR(w.created_at) +
              (w.note ? " · " + esc(w.note) : "") + "</small></div></div>" +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' + pill +
              (w.status === "pending"
                ? '<button class="btn btn-gold btn-sm" data-wd-ok="' + w.id + '">' +
                    L("Approuver", "Approve") + "</button>" +
                  '<button class="btn btn-ghost btn-sm" data-wd-no="' + w.id + '">' +
                    L("Rejeter", "Reject") + "</button>"
                : "") +
            "</div></div>";
        wrap.appendChild(row);
      });
      wrap.querySelectorAll("[data-wd-ok]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          wdAction(btn.getAttribute("data-wd-ok"), "approve");
        });
      });
      wrap.querySelectorAll("[data-wd-no]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          wdAction(btn.getAttribute("data-wd-no"), "reject");
        });
      });
    });
  }

  /* ---------- tabs ---------- */
  var ALL_TABS = ["kyc", "users", "team", "adjust", "tx", "settings", "payments",
                  "store", "withdrawals", "waitlist"];

  function canSee(tab) {
    if (isSuper()) return true;
    var acc = state.me && state.me.access;
    if (!acc || typeof acc !== "object") return true;
    return acc[tab] !== false;
  }

  function selectTab(name) {
    if (!canSee(name)) name = "kyc";
    document.querySelectorAll(".admin-tab").forEach(function (t) {
      t.classList.toggle("active", t.getAttribute("data-tab") === name);
    });
    ALL_TABS.forEach(function (n) {
      var el = $("tab-" + n);
      if (el) el.hidden = n !== name;
    });
  }

  function applyTabVisibility() {
    document.querySelectorAll(".admin-tab").forEach(function (t) {
      t.hidden = !canSee(t.getAttribute("data-tab"));
    });
    var active = document.querySelector(".admin-tab.active");
    if (active && !canSee(active.getAttribute("data-tab"))) selectTab("kyc");
  }

  document.querySelectorAll(".admin-tab").forEach(function (tab) {
    tab.addEventListener("click", function () { selectTab(tab.getAttribute("data-tab")); });
  });

  /* ---------- wiring ---------- */
  $("adj-submit").addEventListener("click", submitAdjustment);
  if ($("sp-save")) {
    $("sp-save").addEventListener("click", saveProduct);
    $("sp-reset").addEventListener("click", resetProductForm);
  }
  $("save-settings").addEventListener("click", function () { saveSettings(false); });
  $("fx-add").addEventListener("click", addCurrency);
  $("acc-pass-btn").addEventListener("click", changePassword);
  $("export-users").addEventListener("click", exportUsers);
  $("export-tx").addEventListener("click", exportTx);
  $("export-waitlist").addEventListener("click", exportWaitlist);
  $("logout-btn").addEventListener("click", function () { FDS.logout(); });

  if ($("pay-test")) {
    $("pay-test").addEventListener("click", function () {
      var b = this;
      b.disabled = true;
      renderPayStatus().then(function () {
        b.disabled = false;
        var ok = $("pay-ok");
        ok.hidden = false; ok.className = "form-msg ok";
        ok.textContent = L("Statut actualisé.", "Status refreshed.");
        setTimeout(function () { ok.hidden = true; }, 3000);
      });
    });
    $("pay-copy-url").addEventListener("click", function () {
      var url = $("pay-url").textContent || "";
      if (url.indexOf("http") !== 0) {
        alert(L("URL pas encore disponible — déploie le site d'abord.",
                "URL not available yet — deploy the site first."));
        return;
      }
      var done = function () {
        var ok = $("pay-ok");
        ok.hidden = false; ok.className = "form-msg ok";
        ok.textContent = L("URL copiée !", "URL copied!");
        setTimeout(function () { ok.hidden = true; }, 3000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done).catch(function () { prompt("Copy:", url); });
      } else {
        prompt("Copy:", url);
      }
    });
  }

  document.addEventListener("fds:lang", function () { renderAll(); });

  /* ---------- boot ---------- */
  loadProfile().then(loadMyProfile).then(function (profile) {
    if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
      window.location.href = "dashboard.html";
      return null;
    }
    state.me = profile;
    var badge = $("role-badge");
    if (badge) {
      badge.textContent = profile.role === "super_admin" ? "SUPER ADMIN" : "ADMIN";
      if (profile.role === "super_admin") badge.classList.add("badge-super");
    }
    applyTabVisibility();
    return loadAll().then(renderAll).then(applyTabVisibility);
  });
})();
