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
    custom: true,
  };

  function mixChannel(c, target, ratio) {
    return Math.round(c + (target - c) * ratio);
  }

  function mixWithWhite(r, g, b, ratio) {
    return mixChannel(r, 255, ratio) + " " + mixChannel(g, 255, ratio) + " " + mixChannel(b, 255, ratio);
  }

  function scaleRgb(r, g, b, factor) {
    return Math.round(r * factor) + " " + Math.round(g * factor) + " " + Math.round(b * factor);
  }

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

    var brandColor = localStorage.getItem("app_primary_color");
    if (brandColor && /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(brandColor)) {
      var clean = brandColor.slice(1);
      if (clean.length === 3) {
        clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
      }
      var bi = parseInt(clean, 16);
      if (!isNaN(bi)) {
        var r = (bi >> 16) & 255;
        var g = (bi >> 8) & 255;
        var b = bi & 255;
        var rgb = r + " " + g + " " + b;
        var lum = 0.299 * r + 0.587 * g + 0.114 * b;
        var maxC = Math.max(r, g, b);
        var minC = Math.min(r, g, b);

        root.style.setProperty("--accent-500", rgb);
        root.style.setProperty("--accent-600", rgb);
        root.style.setProperty("--accent-700", rgb);

        if (lum < 75) {
          if (maxC - minC <= 35) {
            root.style.setProperty("--accent-dark-fill", "79 70 229");
            root.style.setProperty("--accent-dark-hover", "99 102 241");
            root.style.setProperty("--accent-dark-text", "129 140 248");
          } else {
            root.style.setProperty("--accent-dark-fill", mixWithWhite(r, g, b, 0.35));
            root.style.setProperty("--accent-dark-hover", mixWithWhite(r, g, b, 0.48));
            root.style.setProperty("--accent-dark-text", mixWithWhite(r, g, b, 0.65));
          }
        } else if (lum < 155) {
          root.style.setProperty("--accent-dark-fill", rgb);
          root.style.setProperty("--accent-dark-hover", mixWithWhite(r, g, b, 0.18));
          root.style.setProperty("--accent-dark-text", mixWithWhite(r, g, b, 0.52));
        } else {
          root.style.setProperty("--accent-dark-fill", scaleRgb(r, g, b, 0.78));
          root.style.setProperty("--accent-dark-hover", scaleRgb(r, g, b, 0.66));
          root.style.setProperty("--accent-dark-text", rgb);
        }

        root.setAttribute("data-accent", "custom");
      }
    } else {
      var rawAccent = localStorage.getItem("app_accent") || "indigo";
      var accent = ALLOWED_ACCENTS[rawAccent] ? rawAccent : "indigo";
      root.setAttribute("data-accent", accent);
    }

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
