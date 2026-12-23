/* Full Digi Store — shared i18n + session helpers (FR / EN) */
(function () {
  "use strict";

  var LANG_KEY = "fds-lang";
  var SESSION_KEY = "fds_session";

  var TITLES = {
    fr: "Full Digi Store — Cartes Visa virtuelles & Marketplace",
    en: "Full Digi Store — Virtual Visa Cards & Marketplace"
  };

  var lang = localStorage.getItem(LANG_KEY) || "fr";

  function applyLang(next) {
    lang = next;
    localStorage.setItem(LANG_KEY, lang);
    document.documentElement.lang = lang;
    if (TITLES[lang]) document.title = TITLES[lang];

    document.querySelectorAll("[data-fr]").forEach(function (el) {
      var v = lang === "fr" ? el.getAttribute("data-fr") : el.getAttribute("data-en");
      if (v !== null) el.textContent = v;
    });
    document.querySelectorAll("[data-fr-ph]").forEach(function (el) {
      el.placeholder = lang === "fr" ? el.getAttribute("data-fr-ph") : el.getAttribute("data-en-ph");
    });
    document.querySelectorAll("[data-fr-html]").forEach(function (el) {
      var v = lang === "fr" ? el.getAttribute("data-fr-html") : el.getAttribute("data-en-html");
      if (v !== null) el.innerHTML = v;
    });
    var meta = document.querySelector('meta[name="description"]');
    if (meta) {
      var d = lang === "fr" ? meta.getAttribute("data-fr") : meta.getAttribute("data-en");
      if (d) meta.setAttribute("content", d);
    }
    document.querySelectorAll(".lang-btn").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-lang") === lang);
    });
    document.dispatchEvent(new CustomEvent("fds:lang", { detail: lang }));
  }

  function getLang() { return lang; }

  function bindLangToggle() {
    document.querySelectorAll(".lang-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        applyLang(b.getAttribute("data-lang"));
      });
    });
  }

  /* ---------- session (Supabase auth via BFF) ---------- */
  var Session = {
    get: function () {
      try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); }
      catch (e) { return null; }
    },
    set: function (s) { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); },
    clear: function () { localStorage.removeItem(SESSION_KEY); },
    token: function () {
      var s = Session.get();
      return s && s.access_token ? s.access_token : null;
    }
  };

  function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    var tok = Session.token();
    if (tok) headers["Authorization"] = "Bearer " + tok;
    return fetch(path, Object.assign({}, opts, { headers: headers })).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        return { ok: res.ok, status: res.status, body: body };
      });
    });
  }

  /* Translate common Supabase auth errors */
  function authErrorBody(body, fallback) {
    var msg = (body && (body.msg || body.message || body.error_description || body.error)) || fallback || "Erreur inconnue";
    var map = {
      "User already registered": ["Cet e-mail est déjà inscrit.", "This email is already registered."],
      "Invalid login credentials": ["E-mail ou mot de passe incorrect.", "Invalid email or password."],
      "Password should be at least 6 characters": ["Le mot de passe doit contenir au moins 6 caractères.", "Password must be at least 6 characters."],
      "Email not confirmed": ["E-mail non confirmé.", "Email not confirmed."],
      "card_already_exists": ["Vous avez déjà une carte.", "You already have a card."],
      "no_card": ["Aucune carte trouvée.", "No card found."],
      "card_not_active": ["La carte n'est pas active.", "The card is not active."],
      "invalid_amount": ["Montant invalide.", "Invalid amount."],
      "amount_too_high": ["Montant trop élevé.", "Amount too high."],
      "not_authenticated": ["Connexion requise.", "Sign-in required."]
    };
    var hit = null;
    Object.keys(map).forEach(function (k) {
      if (!hit && String(msg).toLowerCase().indexOf(k.toLowerCase()) !== -1) hit = map[k];
    });
    if (hit) return hit[lang === "fr" ? 0 : 1];
    return hit2(msg) || String(msg);

    function hit2(m) { return null; }
  }

  function requireAuth(redirect) {
    if (!Session.token()) {
      window.location.href = redirect || "app.html";
      return false;
    }
    return true;
  }

  function logout() {
    var tok = Session.token();
    if (tok) {
      fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Authorization": "Bearer " + tok, "Content-Type": "application/json" }
      }).catch(function () {});
    }
    Session.clear();
    window.location.href = "index.html";
  }

  window.FDS = {
    applyLang: applyLang,
    getLang: getLang,
    bindLangToggle: bindLangToggle,
    Session: Session,
    api: api,
    authErrorBody: authErrorBody,
    requireAuth: requireAuth,
    logout: logout
  };

  /* ---------- Country dropdown (searchable, payment markets first) ---------- */
  var CDS =
    /* 💳 African mobile-money markets (Monerails footprint) — first in the list */
    "🇨🇲|Cameroun;🇨🇮|Côte d'Ivoire;🇸🇳|Sénégal;🇲🇱|Mali;🇧🇫|Burkina Faso;🇧🇯|Bénin;🇹🇬|Togo;🇳🇪|Niger;" +
    "🇨🇩|RDC;🇨🇬|Congo;🇬🇦|Gabon;🇬🇳|Guinée;🇬🇼|Guinée-Bissau;🇬🇶|Guinée équatoriale;" +
    "🇷🇼|Rwanda;🇰🇪|Kenya;🇺🇬|Ouganda;🇹🇿|Tanzanie;🇿🇲|Zambie;🇿🇼|Zimbabwe;🇲🇼|Malawi;🇲🇿|Mozambique;" +
    "🇲🇬|Madagascar;🇬🇭|Ghana;🇳🇬|Nigeria;🇪🇹|Éthiopie;🇲🇺|Maurice;🇸🇨|Seychelles;🇰🇲|Comores;" +
    /* Rest of the world (alphabetical) */
    ";🇦🇫|Afghanistan;🇦🇱|Albanie;🇩🇿|Algérie;🇩🇪|Allemagne;🇦🇩|Andorre;🇦🇴|Angola;🇦🇬|Antigua-et-Barbuda;" +
    "🇦🇷|Argentine;🇦🇲|Arménie;🇦🇺|Australie;🇦🇹|Autriche;🇦🇿|Azerbaïdjan;🇧🇸|Bahamas;🇧🇭|Bahreïn;🇧🇩|Bangladesh;" +
    "🇧🇧|Barbade;🇧🇾|Biélorussie;🇧🇪|Belgique;🇧🇿|Belize;🇧🇹|Bhoutan;🇧🇴|Bolivie;🇧🇦|Bosnie-Herzégovine;" +
    "🇧🇼|Botswana;🇧🇷|Brésil;🇧🇳|Brunei;🇧🇬|Bulgarie;🇨🇻|Cap-Vert;🇰🇭|Cambodge;🇨🇦|Canada;🇨🇱|Chili;🇨🇳|Chine;" +
    "🇨🇾|Chypre;🇨🇴|Colombie;🇨🇷|Costa Rica;🇭🇷|Croatie;🇨🇺|Cuba;🇩🇰|Danemark;🇩🇯|Djibouti;🇩🇲|Dominique;" +
    "🇪🇬|Égypte;🇦🇪|Émirats arabes unis;🇪🇨|Équateur;🇪🇷|Erythrée;🇪🇸|Espagne;🇪🇪|Estonie;🇸🇿|Eswatini;" +
    "🇫🇯|Fidji;🇫🇮|Finlande;🇫🇷|France;🇬🇲|Gambie;🇬🇪|Géorgie;🇬🇷|Grèce;🇬🇩|Grenade;🇬🇹|Guatemala;🇭🇹|Haïti;" +
    "🇭🇳|Honduras;🇭🇺|Hongrie;🇮🇳|Inde;🇮🇩|Indonésie;🇮🇶|Irak;🇮🇷|Iran;🇮🇪|Irlande;🇮🇸|Islande;🇮🇱|Israël;" +
    "🇮🇹|Italie;🇯🇲|Jamaïque;🇯🇵|Japon;🇯🇴|Jordanie;🇰🇿|Kazakhstan;🇰🇮|Kiribati;🇰🇬|Kirghizistan;🇰🇼|Koweït;" +
    "🇱🇦|Laos;🇱🇸|Lesotho;🇱🇻|Lettonie;🇱🇧|Liban;🇱🇷|Liberia;🇱🇾|Libye;🇱🇮|Liechtenstein;🇱🇹|Lituanie;" +
    "🇱🇺|Luxembourg;🇲🇾|Malaisie;🇲🇻|Maldives;🇲🇹|Malte;🇲🇭|Îles Marshall;🇲🇺|Maurice;" +
    "🇲🇷|Mauritanie;🇲🇽|Mexique;🇫🇲|Micronésie;🇲🇩|Moldavie;🇲🇨|Monaco;🇲🇳|Mongolie;🇲🇪|Monténégro;🇲🇦|Maroc;" +
    "🇲🇲|Birmanie;🇳🇦|Namibie;🇳🇷|Nauru;🇳🇵|Népal;🇳🇮|Nicaragua;🇳🇺|Niue;🇳🇿|Nouvelle-Zélande;🇳🇴|Norvège;" +    "🇴🇲|Oman;🇵🇰|Pakistan;🇵🇼|Palaos;🇵🇸|Palestine;🇵🇦|Panama;🇵🇬|Papouasie-Nouvelle-Guinée;🇵🇾|Paraguay;" +
    "🇳🇱|Pays-Bas;🇵🇪|Pérou;🇵🇭|Philippines;🇵🇱|Pologne;🇵🇹|Portugal;🇶🇦|Qatar;🇨🇿|République tchèque;" +
    "🇩🇴|République dominicaine;🇷🇴|Roumanie;🇬🇧|Royaume-Uni;🇷🇺|Russie;🇰🇳|Saint-Kitts-et-Nevis;" +
    "🇱🇨|Sainte-Lucie;🇻🇨|Saint-Vincent-et-les-Grenadines;🇼🇸|Samoa;🇸🇲|San Marin;🇸🇹|Sao Tomé-et-Principe;" +
    "🇸🇦|Arabie saoudite;🇷🇸|Serbie;🇸🇱|Sierra Leone;🇸🇬|Singapour;🇸🇰|Slovaquie;🇸🇮|Slovénie;🇸🇧|Îles Salomon;" +
    "🇸🇴|Somalie;🇸🇩|Soudan;🇸🇸|Soudan du Sud;🇱🇰|Sri Lanka;🇸🇪|Suède;🇨🇭|Suisse;🇸🇷|Suriname;🇸🇾|Syrie;" +
    "🇹🇯|Tadjikistan;🇹🇼|Taïwan;🇹🇭|Thaïlande;🇹🇱|Timor oriental;🇹🇴|Tonga;🇹🇹|Trinité-et-Tobago;🇹🇳|Tunisie;" +
    "🇹🇷|Turquie;🇹🇲|Turkménistan;🇹🇻|Tuvalu;🇺🇦|Ukraine;🇺🇾|Uruguay;🇺🇸|États-Unis;🇻🇺|Vanuatu;🇻🇦|Vatican;" +
    "🇻🇪|Venezuela;🇻🇳|Viêt Nam;🇾🇪|Yémen";

  function mountCountries() {
    try {
      var inputs = document.querySelectorAll("input[data-countries]");
      if (!inputs.length) return;
      if (!document.getElementById("fds-countries")) {
        var dl = document.createElement("datalist");
        dl.id = "fds-countries";
        CDS.split(";").forEach(function (entry) {
          if (!entry) return;
          var parts = entry.split("|");
          var opt = document.createElement("option");
          opt.value = parts[1] || "";
          opt.textContent = (parts[0] || "") + " " + (parts[1] || "");
          dl.appendChild(opt);
        });
        document.body.appendChild(dl);
      }
      inputs.forEach(function (inp) { inp.setAttribute("list", "fds-countries"); });
    } catch (err) { /* progressive enhancement */ }
  }

  /* ---------- Mobile menu (hamburger) ---------- */
  function initMobileMenu() {
    try {
      var inner = document.querySelector(".nav-inner");
      if (!inner || document.getElementById("fds-burger")) return;
      var links = document.querySelector(".nav-links");
      var actions = document.querySelector(".nav-actions");
      var actionAnchors = actions
        ? Array.prototype.slice.call(actions.querySelectorAll("a")).filter(function (a) {
            return !a.hasAttribute("hidden");
          })
        : [];
      if (!links && actionAnchors.length < 2) return;
      var parts = [];
      if (links) parts.push(links.innerHTML);
      actionAnchors.forEach(function (a) { parts.push(a.outerHTML); });
      if (!parts.length) return;

      var burger = document.createElement("button");
      burger.type = "button";
      burger.id = "fds-burger";
      burger.className = "fds-burger";
      burger.setAttribute("aria-label", "Menu");
      burger.setAttribute("aria-expanded", "false");
      burger.innerHTML = "<span></span><span></span><span></span>";
      inner.insertBefore(burger, inner.firstChild);

      var panel = document.createElement("nav");
      panel.id = "fds-mobile-menu";
      panel.className = "fds-mobile-menu";
      panel.setAttribute("aria-label", "Menu");
      panel.innerHTML = parts.join("");
      document.body.appendChild(panel);

      function close() {
        panel.classList.remove("open");
        burger.classList.remove("open");
        burger.setAttribute("aria-expanded", "false");
      }
      burger.addEventListener("click", function () {
        var open = panel.classList.toggle("open");
        burger.classList.toggle("open", open);
        burger.setAttribute("aria-expanded", open ? "true" : "false");
      });
      panel.addEventListener("click", function (e) {
        if (e.target.closest && e.target.closest("a")) close();
      });
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape") close();
      });
    } catch (err) { /* menu is progressive enhancement */ }
  }

  document.addEventListener("DOMContentLoaded", function () {
    bindLangToggle();
    applyLang(lang);
    initMobileMenu();
    mountCountries();
  });
})();
