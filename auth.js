/* Full Digi Store — auth page (signup / login) */
(function () {
  "use strict";

  var errBox = document.getElementById("auth-error");
  var signupForm = document.getElementById("signup-form");
  var loginForm = document.getElementById("login-form");

  function showError(msg) {
    errBox.hidden = false;
    errBox.textContent = msg;
  }
  function clearError() {
    errBox.hidden = true;
    errBox.textContent = "";
  }
  function busy(btn, on) {
    btn.disabled = on;
    btn.style.opacity = on ? "0.6" : "";
  }
  function saveSession(sess) {
    if (sess && sess.access_token) {
      FDS.Session.set({
        access_token: sess.access_token,
        refresh_token: sess.refresh_token || null,
        expires_at: sess.expires_at || null,
        user: sess.user || null
      });
      return true;
    }
    return false;
  }

  /* Tabs */
  document.querySelectorAll(".auth-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      clearError();
      var name = tab.getAttribute("data-tab");
      document.querySelectorAll(".auth-tab").forEach(function (t) {
        t.classList.toggle("active", t === tab);
      });
      signupForm.hidden = name !== "signup";
      loginForm.hidden = name !== "login";
    });
  });

  /* Signup */
  signupForm.addEventListener("submit", function (e) {
    e.preventDefault();
    clearError();
    var name = document.getElementById("su-name").value.trim();
    var country = document.getElementById("su-country").value.trim();
    var email = document.getElementById("su-email").value.trim();
    var password = document.getElementById("su-password").value;

    if (!name || !country || !email || !password) {
      return showError(FDS.getLang() === "fr" ? "Veuillez remplir tous les champs." : "Please fill in all fields.");
    }
    if (password.length < 6) {
      return showError(FDS.getLang() === "fr" ? "Le mot de passe doit contenir au moins 6 caractères." : "Password must be at least 6 characters.");
    }

    var btn = document.getElementById("su-submit");
    busy(btn, true);
    FDS.api("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        email: email,
        password: password,
        data: { full_name: name, country: country }
      })
    }).then(function (r) {
      busy(btn, false);
      if (r.ok && saveSession(r.body)) {
        window.location.href = "dashboard.html";
      } else if (r.ok) {
        // Email confirmation required (not expected in test mode)
        showError(FDS.getLang() === "fr"
          ? "Compte créé ! Vérifiez votre e-mail pour confirmer, puis connectez-vous."
          : "Account created! Check your email to confirm, then sign in.");
        document.querySelector('[data-tab="login"]').click();
      } else {
        showError(FDS.authErrorBody(r.body, null));
      }
    }).catch(function () {
      busy(btn, false);
      showError(FDS.getLang() === "fr" ? "Erreur réseau — réessayez." : "Network error — please retry.");
    });
  });

  /* Login */
  loginForm.addEventListener("submit", function (e) {
    e.preventDefault();
    clearError();
    var email = document.getElementById("li-email").value.trim();
    var password = document.getElementById("li-password").value;
    if (!email || !password) {
      return showError(FDS.getLang() === "fr" ? "Veuillez remplir tous les champs." : "Please fill in all fields.");
    }
    var btn = document.getElementById("li-submit");
    busy(btn, true);
    FDS.api("/api/auth/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email: email, password: password })
    }).then(function (r) {
      busy(btn, false);
      if (r.ok && saveSession(r.body)) {
        window.location.href = "dashboard.html";
      } else {
        showError(FDS.authErrorBody(r.body, null));
      }
    }).catch(function () {
      busy(btn, false);
      showError(FDS.getLang() === "fr" ? "Erreur réseau — réessayez." : "Network error — please retry.");
    });
  });

  /* Already logged in → dashboard */
  if (FDS.Session.token()) {
    window.location.href = "dashboard.html";
  }
})();
