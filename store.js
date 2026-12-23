/* Full Digi Store — boutique (catalogue, panier, checkout, mes achats) */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  function L(fr, en) { return FDS.getLang() === "fr" ? fr : en; }
  function money(minor) {
    return Number(minor / 100).toLocaleString(FDS.getLang() === "fr" ? "fr-FR" : "en-US",
      { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " $";
  }
  function fmtDate(iso) {
    return new Date(iso).toLocaleDateString(FDS.getLang() === "fr" ? "fr-FR" : "en-US",
      { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function rpc(name, body) {
    return FDS.api("/api/rest/rpc/" + name, { method: "POST", body: JSON.stringify(body || {}) });
  }

  var state = {
    products: [], cart: [], cat: "all", search: "",
    modalId: null, openOrderId: null
  };

  /* ---------- cart persistence ---------- */
  function loadCart() {
    try { state.cart = JSON.parse(localStorage.getItem("fds_cart") || "[]"); }
    catch (e) { state.cart = []; }
    if (!Array.isArray(state.cart)) state.cart = [];
  }
  function saveCart() {
    localStorage.setItem("fds_cart", JSON.stringify(state.cart));
    renderCart();
  }
  function cartCount() {
    return state.cart.reduce(function (s, l) { return s + l.qty; }, 0);
  }
  function cartTotal() {
    return state.cart.reduce(function (s, l) {
      var p = productById(l.id);
      return s + (p ? p.price_minor * l.qty : 0);
    }, 0);
  }
  function productById(id) {
    return state.products.find(function (p) { return p.id === id; });
  }

  /* ---------- data ---------- */
  function loadProducts() {
    return FDS.api("/api/rest/products?select=*&active=eq.true&order=created_at.desc").then(function (r) {
      state.products = (r.ok && r.body) || [];
      // drop cart lines whose product disappeared
      var before = state.cart.length;
      state.cart = state.cart.filter(function (l) { return productById(l.id); });
      if (state.cart.length !== before) saveCart(); else renderCart();
      renderCats();
      renderGrid();
    });
  }

  /* ---------- categories ---------- */
  function categories() {
    var seen = {};
    state.products.forEach(function (p) { seen[p.category || "autres"] = true; });
    return Object.keys(seen).sort();
  }
  function renderCats() {
    var wrap = $("cat-chips");
    var cats = categories();
    if (state.cat !== "all" && cats.indexOf(state.cat) === -1) state.cat = "all";
    var html = '<button class="cat-chip' + (state.cat === "all" ? " active" : "") +
      '" data-cat="all">' + L("Tous", "All") + "</button>";
    cats.forEach(function (c) {
      html += '<button class="cat-chip' + (state.cat === c ? " active" : "") +
        '" data-cat="' + esc(c) + '">' + esc(c) + "</button>";
    });
    wrap.innerHTML = html;
    wrap.querySelectorAll(".cat-chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        state.cat = chip.getAttribute("data-cat");
        renderCats();
        renderGrid();
      });
    });
  }

  /* ---------- grid ---------- */
  function tileClass(p) {
    /* colour by product type: video/pdf/image/audio/link/ebook/software/other */
    var t = p && p.type && String(p.type) ? String(p.type) : "other";
    var known = { video: 1, pdf: 1, image: 1, audio: 1, link: 1, ebook: 1, software: 1, other: 1 };
    return known[t] ? "tile-type-" + t : "tile-1";
  }

  var TYPE_ICON = { video: "🎬", pdf: "📄", image: "🖼️", audio: "🎧", link: "🔗", ebook: "📚", software: "💾", other: "📦" };
  var TYPE_LABEL = {
    video: { fr: "Lien vidéo", en: "Video link" },
    pdf: { fr: "Document PDF", en: "PDF document" },
    image: { fr: "Photo / image", en: "Photo / image" },
    audio: { fr: "Audio", en: "Audio" },
    link: { fr: "Lien", en: "Link" },
    ebook: { fr: "Ebook", en: "Ebook" },
    software: { fr: "Logiciel", en: "Software" },
    other: { fr: "Autre", en: "Other" }
  };
  function typeKey(p) {
    return p.type && TYPE_LABEL[p.type] ? p.type : "other";
  }
  function typeLabel(p) {
    var t = typeKey(p);
    return L(TYPE_LABEL[t].fr, TYPE_LABEL[t].en);
  }
  function typeChip(p) {
    var t = typeKey(p);
    return '<span class="pt-type">' + TYPE_ICON[t] + " " + L(TYPE_LABEL[t].fr, TYPE_LABEL[t].en) + "</span>";
  }

  function renderGrid() {
    var grid = $("product-grid");
    var q = state.search.trim().toLowerCase();
    var rows = state.products.filter(function (p) {
      if (state.cat !== "all" && (p.category || "autres") !== state.cat) return false;
      if (!q) return true;
      return (p.name + " " + p.description + " " + p.category + " " + typeLabel(p)).toLowerCase().indexOf(q) !== -1;
    });
    $("store-empty").hidden = rows.length > 0;
    grid.innerHTML = "";
    rows.forEach(function (p) {
      var card = document.createElement("article");
      card.className = "product-card";
      card.innerHTML =
        '<div class="product-tile ' + tileClass(p) + '">' + esc(p.emoji || "🛍️") + "</div>" +
        '<div class="product-body">' +
          '<span class="product-cat">' + esc(p.category || "autres") + "</span>" + typeChip(p) +
          '<h3 class="product-name">' + esc(p.name) + "</h3>" +
          '<p class="product-desc">' + esc(p.description || "") + "</p>" +
          '<div class="product-foot">' +
            '<span class="product-price">' + money(p.price_minor) + "</span>" +
            '<button class="product-add" data-add="' + p.id + '">' + L("+ Panier", "+ Cart") + "</button>" +
          "</div>" +
        "</div>";
      card.addEventListener("click", function (e) {
        if (e.target.getAttribute("data-add")) return;
        openModal(p.id);
      });
      grid.appendChild(card);
    });
    grid.querySelectorAll("[data-add]").forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        addToCart(btn.getAttribute("data-add"));
      });
    });
  }

  /* ---------- modal ---------- */
  function openModal(id) {
    var p = productById(id);
    if (!p) return;
    state.modalId = id;
    $("modal-emoji").textContent = p.emoji || "🛍️";
    $("modal-cat").textContent = (p.category || "autres") + " · " + typeLabel(p);
    $("modal-name").textContent = p.name;
    $("modal-desc").textContent = p.description || "";
    $("modal-price").textContent = money(p.price_minor);
    $("modal-overlay").hidden = false;
  }
  function closeModal() { $("modal-overlay").hidden = true; state.modalId = null; }
  $("modal-close").addEventListener("click", closeModal);
  $("modal-overlay").addEventListener("click", function (e) {
    if (e.target === $("modal-overlay")) closeModal();
  });
  $("modal-add").addEventListener("click", function () {
    if (state.modalId) addToCart(state.modalId);
    closeModal();
    openDrawer();
  });

  /* ---------- cart ---------- */
  function addToCart(id) {
    var p = productById(id);
    if (!p) return;
    var line = state.cart.find(function (l) { return l.id === id; });
    if (line) { if (line.qty < 99) line.qty += 1; }
    else state.cart.push({ id: id, qty: 1 });
    saveCart();
    var ok = $("checkout-ok");
    ok.hidden = false; ok.className = "form-msg ok";
    ok.textContent = L("Ajouté au panier : ", "Added to cart: ") + p.name;
    setTimeout(function () { ok.hidden = true; }, 2200);
  }

  function renderCart() {
    var n = cartCount();
    var badge = $("cart-count");
    badge.hidden = n === 0;
    badge.textContent = n;
    var wrap = $("drawer-items");
    $("drawer-empty").hidden = state.cart.length > 0;
    $("cart-total").textContent = money(cartTotal());
    $("checkout-btn").disabled = state.cart.length === 0;
    wrap.innerHTML = "";
    state.cart.forEach(function (line) {
      var p = productById(line.id);
      if (!p) return;
      var el = document.createElement("div");
      el.className = "cart-line";
      el.innerHTML =
        '<div class="cart-line-emoji">' + esc(p.emoji || "🛍️") + "</div>" +
        '<div class="cart-line-info"><strong>' + esc(p.name) + "</strong>" +
          "<small>" + money(p.price_minor) + "</small></div>" +
        '<div class="qty-row">' +
          '<button class="qty-btn" data-dec="' + p.id + '">−</button>' +
          '<span class="qty-val">' + line.qty + "</span>" +
          '<button class="qty-btn" data-inc="' + p.id + '">+</button>' +
        "</div>" +
        '<button class="cart-line-remove" data-rm="' + p.id + '" aria-label="Retirer">🗑</button>';
      wrap.appendChild(el);
    });
    wrap.querySelectorAll("[data-inc]").forEach(function (b) {
      b.addEventListener("click", function () {
        var l = state.cart.find(function (x) { return x.id === b.getAttribute("data-inc"); });
        if (l && l.qty < 99) { l.qty += 1; saveCart(); }
      });
    });
    wrap.querySelectorAll("[data-dec]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-dec");
        var l = state.cart.find(function (x) { return x.id === id; });
        if (!l) return;
        l.qty -= 1;
        if (l.qty <= 0) state.cart = state.cart.filter(function (x) { return x.id !== id; });
        saveCart();
      });
    });
    wrap.querySelectorAll("[data-rm]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-rm");
        state.cart = state.cart.filter(function (x) { return x.id !== id; });
        saveCart();
      });
    });
  }

  function openDrawer() {
    $("cart-drawer").classList.add("open");
    $("cart-drawer").setAttribute("aria-hidden", "false");
    $("drawer-overlay").hidden = false;
  }
  function closeDrawer() {
    $("cart-drawer").classList.remove("open");
    $("cart-drawer").setAttribute("aria-hidden", "true");
    $("drawer-overlay").hidden = true;
  }
  $("cart-open").addEventListener("click", openDrawer);
  $("cart-close").addEventListener("click", closeDrawer);
  $("drawer-overlay").addEventListener("click", closeDrawer);

  /* ---------- checkout ---------- */
  $("checkout-btn").addEventListener("click", function () {
    var ok = $("checkout-ok"), err = $("checkout-err");
    ok.hidden = true; err.hidden = true;
    if (!state.cart.length) return;
    if (!FDS.Session.get()) {
      if (confirm(L("Connecte-toi pour payer. Aller à la connexion ?",
                    "Sign in to pay. Go to sign in?"))) {
        window.location.href = "app.html";
      }
      return;
    }
    var btn = $("checkout-btn");
    btn.disabled = true;
    var items = state.cart.map(function (l) {
      return { product_id: l.id, qty: l.qty };
    });
    rpc("checkout", { p_items: items }).then(function (r) {
      btn.disabled = false;
      if (r.ok) {
        var order = Array.isArray(r.body) ? r.body[0] : r.body;
        state.cart = [];
        saveCart();
        ok.hidden = false; ok.className = "form-msg ok";
        ok.textContent = L(
          "✅ Commande payée (" + money(order.total_minor) + ") ! Retrouve-la dans « Mes achats ».",
          "✅ Order paid (" + money(order.total_minor) + ")! Find it in “My purchases”.");
        loadPurchases();
      } else {
        err.hidden = false; err.className = "form-msg err";
        err.textContent = FDS.authErrorBody(r.body, L("Paiement refusé.", "Payment refused."));
      }
    }).catch(function () {
      btn.disabled = false;
      err.hidden = false; err.className = "form-msg err";
      err.textContent = L("Erreur réseau.", "Network error.");
    });
  });

  /* ---------- purchases ---------- */
  function loadPurchases() {
    if (!FDS.Session.get()) return Promise.resolve();
    return FDS.api("/api/rest/orders?select=*,items:order_items(*,products(name,emoji,delivery))" +
      "&order=created_at.desc&limit=50").then(function (r) {
      var orders = (r.ok && r.body) || [];
      var wrap = $("purchases-list");
      $("purchases-empty").hidden = orders.length > 0;
      wrap.innerHTML = "";
      orders.forEach(function (o) {
        var card = document.createElement("div");
        card.className = "purchase-card";
        var itemsHtml = (o.items || []).map(function (it, idx) {
          var prod = it.products || {};
          return '<div class="purchase-item">' +
            '<span class="pi-emoji">' + esc(prod.emoji || "📦") + "</span>" +
            '<div class="pi-info"><strong>' + esc(it.name) + " ×" + it.qty + "</strong>" +
              "<small>" + money(it.price_minor) + (it.qty > 1 ? " · " + money(it.price_minor * it.qty) + " " + L("au total", "total") : "") + "</small>" +
              '<button class="pi-toggle" data-order="' + o.id + '" data-idx="' + idx + '">' +
                L("🔓 Voir le contenu", "🔓 Reveal content") + "</button>" +
              '<div class="pi-delivery" id="dv-' + o.id + "-" + idx + '" hidden></div>' +
            "</div></div>";
        }).join("");
        card.innerHTML =
          '<div class="purchase-head">' +
            "<div><strong>#" + esc(String(o.id).slice(0, 8).toUpperCase()) + "</strong> " +
              "<small>" + fmtDate(o.created_at) + "</small></div>" +
            '<span class="purchase-total">' + money(o.total_minor) + "</span>" +
          "</div>" + itemsHtml;
        wrap.appendChild(card);
      });
      wrap.querySelectorAll(".pi-toggle").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var oid = btn.getAttribute("data-order");
          var idx = btn.getAttribute("data-idx");
          var box = $("dv-" + oid + "-" + idx);
          var order = orders.find(function (x) { return x.id === oid; });
          var it = order && (order.items || [])[parseInt(idx, 10)];
          var prod = (it && it.products) || {};
          box.textContent = prod.delivery ||
            L("(Contenu non disponible — contacte le support.)",
              "(Content unavailable — contact support.)");
          box.hidden = false;
          btn.hidden = true;
        });
      });
    }).catch(function () {});
  }

  function showView(name) {
    var isShop = name === "shop";
    $("view-shop").hidden = !isShop;
    $("purchases-panel").hidden = isShop;
    if (!isShop) loadPurchases();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  $("view-purchases").addEventListener("click", function () {
    if (!FDS.Session.get()) {
      if (confirm(L("Connecte-toi pour voir tes achats. Aller à la connexion ?",
                    "Sign in to see your purchases. Go to sign in?"))) {
        window.location.href = "app.html";
      }
      return;
    }
    showView("purchases");
  });
  $("back-shop").addEventListener("click", function () { showView("shop"); });

  /* ---------- search ---------- */
  $("store-search").addEventListener("input", function () {
    state.search = this.value;
    renderGrid();
  });

  /* ---------- lang ---------- */
  document.addEventListener("fds:lang", function () {
    renderCats();
    renderGrid();
    renderCart();
    if (!$("purchases-panel").hidden) loadPurchases();
  });

  /* ---------- boot ---------- */
  FDS.applyLang();
  loadCart();
  renderCart();
  loadProducts();
})();
