/* Full Digi Store — landing interactions (FR / EN) */
(function () {
  "use strict";

  var STORAGE_KEY = "fds-lang";
  var lang = localStorage.getItem(STORAGE_KEY) || "fr";

  var TITLES = {
    fr: "Full Digi Store — Cartes Visa virtuelles & Marketplace",
    en: "Full Digi Store — Virtual Visa Cards & Marketplace"
  };

  function applyLang(next) {
    lang = next;
    localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.lang = lang;
    document.title = TITLES[lang];

    // Leaf elements carrying both translations
    var nodes = document.querySelectorAll("[data-fr]");
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var value = lang === "fr" ? el.getAttribute("data-fr") : el.getAttribute("data-en");
      if (value !== null) el.textContent = value;
    }

    // Placeholders
    var phs = document.querySelectorAll("[data-fr-ph]");
    for (var j = 0; j < phs.length; j++) {
      var p = phs[j];
      p.placeholder = lang === "fr" ? p.getAttribute("data-fr-ph") : p.getAttribute("data-en-ph");
    }

    // Meta description
    var meta = document.querySelector('meta[name="description"]');
    if (meta) {
      var d = lang === "fr" ? meta.getAttribute("data-fr") : meta.getAttribute("data-en");
      if (d) meta.setAttribute("content", d);
    }

    // Toggle buttons
    var btns = document.querySelectorAll(".lang-btn");
    for (var k = 0; k < btns.length; k++) {
      btns[k].classList.toggle("active", btns[k].getAttribute("data-lang") === lang);
    }
  }

  // Language switcher
  var langBtns = document.querySelectorAll(".lang-btn");
  for (var b = 0; b < langBtns.length; b++) {
    langBtns[b].addEventListener("click", function () {
      applyLang(this.getAttribute("data-lang"));
    });
  }

  // FAQ accordion
  var questions = document.querySelectorAll(".faq-q");
  questions.forEach(function (q) {
    q.addEventListener("click", function () {
      var item = q.closest(".faq-item");
      var wasOpen = item.classList.contains("open");
      document.querySelectorAll(".faq-item").forEach(function (it) {
        it.classList.remove("open");
      });
      if (!wasOpen) item.classList.add("open");
    });
  });

  // Waitlist form (front-end demo: stores locally, shows success)
  var form = document.getElementById("waitlist-form");
  if (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = document.getElementById("wl-name");
      var email = document.getElementById("wl-email");
      var country = document.getElementById("wl-country");
      var interest = document.getElementById("wl-interest");

      var missing = null;
      [name, email, country, interest].forEach(function (f) {
        if (!f.value.trim() && !missing) missing = f;
      });
      if (missing) {
        missing.focus();
        missing.style.borderColor = "#e51d2a";
        setTimeout(function () { missing.style.borderColor = ""; }, 1600);
        return;
      }
      if (email.value.indexOf("@") === -1) {
        email.focus();
        email.style.borderColor = "#e51d2a";
        setTimeout(function () { email.style.borderColor = ""; }, 1600);
        return;
      }

      // Persist in Supabase (via BFF proxy) — localStorage fallback if offline
      fetch("/api/rest/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.value.trim(),
          email: email.value.trim(),
          country: country.value.trim(),
          interest: interest.value,
          lang: lang
        })
      }).catch(function () {
        try {
          var entries = JSON.parse(localStorage.getItem("fds-waitlist") || "[]");
          entries.push({
            name: name.value.trim(),
            email: email.value.trim(),
            country: country.value.trim(),
            interest: interest.value,
            lang: lang,
            at: new Date().toISOString()
          });
          localStorage.setItem("fds-waitlist", JSON.stringify(entries));
        } catch (err) { /* storage unavailable — still show success */ }
      }).then(function () {
        form.hidden = true;
        var success = document.getElementById("waitlist-success");
        if (success) success.hidden = false;
      });
    });
  }

  // Init
  applyLang(lang);
})();
