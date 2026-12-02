(function () {
  var ALLOWED_UI_THEMES = {
    "executive-cobalt": true,
    "warm-stone": true,
    "airy-sky": true,
    "pearl-burgundy": true,
  };

  var ALLOWED_ACCENTS = {
    indigo: true,
    blue: true,
    emerald: true,
    amber: true,
    purple: true,
    rose: true,
    orange: true,
    teal: true,
    sky: true,
    pink: true,
    cyan: true,
    slate: true,
    lime: true,
  };

  try {
    var root = document.documentElement;
    var theme = localStorage.getItem("app_theme");
    if (theme === "dark") {
      root.classList.add("dark");
    } else if (
      theme === "system" &&
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
    ) {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }

    var rawAccent = localStorage.getItem("app_accent") || "indigo";
    var accent = ALLOWED_ACCENTS[rawAccent] ? rawAccent : "indigo";
    root.setAttribute("data-accent", accent);

    var brandName = localStorage.getItem("app_company_name");
    if (brandName) {
      var safeName = brandName.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 80);
      if (safeName) {
        document.title = safeName + " \u2014 Corporate Supply Management";
      }
    }

    var compact = localStorage.getItem("app_compact");
    if (compact === "true") {
      root.setAttribute("data-compact", "true");
    } else {
      root.removeAttribute("data-compact");
    }

    var savedUiTheme = localStorage.getItem("app_ui_theme");
    var uiTheme = ALLOWED_UI_THEMES[savedUiTheme] ? savedUiTheme : "executive-cobalt";
    root.setAttribute("data-ui-theme", uiTheme);
  } catch (_) {
    // Ignore storage access errors in restricted browsing contexts.
  }
})();
