// Theme toggle (Auto, Light, Dark) and the home page's transcript filter.
(function () {
  "use strict";
  var root = document.documentElement;
  var labels = { auto: "Auto", light: "Light", dark: "Dark" };
  var order = ["auto", "light", "dark"];

  function current() {
    return root.dataset.theme === "light" || root.dataset.theme === "dark" ? root.dataset.theme : "auto";
  }

  function apply(theme) {
    if (theme === "auto") {
      delete root.dataset.theme;
    } else {
      root.dataset.theme = theme;
    }
    try {
      if (theme === "auto") localStorage.removeItem("theme");
      else localStorage.setItem("theme", theme);
    } catch (error) { /* storage unavailable */ }
    document.querySelectorAll("[data-theme-toggle]").forEach(function (button) {
      button.textContent = labels[theme];
      button.setAttribute("aria-label", "Colour theme: " + (theme === "auto" ? "automatic" : theme) + ". Change theme");
    });
  }

  document.querySelectorAll("[data-theme-toggle]").forEach(function (button) {
    button.addEventListener("click", function () {
      apply(order[(order.indexOf(current()) + 1) % order.length]);
    });
  });
  apply(current());

  var filter = document.querySelector("[data-filter-transcribed]");
  if (filter) {
    var section = document.getElementById("episodes");
    var update = function () { section.classList.toggle("only-transcribed", filter.checked); };
    filter.addEventListener("change", update);
    update();
  }
})();
