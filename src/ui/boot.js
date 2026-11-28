// Classic script loaded in <head>, before any CSS paints, so the first frame
// already has the right theme (NOV-004 rec. 8). Keep the rule in step with
// theme.js: a stored "light" or "dark" wins, otherwise follow the OS.
(function () {
  var stored = null;
  try {
    stored = localStorage.getItem("novalauncher.theme");
  } catch (error) {
    // Storage can be blocked; the OS theme is the documented fallback.
    stored = null;
  }
  var systemDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme =
    stored === "light" || stored === "dark" ? stored : systemDark ? "dark" : "light";
})();
