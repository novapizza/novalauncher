// Startup order (NOV-004 recs 1, 3, 8): theme is already set by boot.js; the
// bundled novasuite snapshot and cached versions are painted first, with no
// network on that path; versions are refreshed only after first paint.
import catalog from "./catalog.data.js";
import { findUpdates, hasActiveInstall, latestReleaseSlugs, renderView, timeAgo } from "./view.js";
import { applyThemeChoice, markThemeChoice, readThemeChoice } from "./theme.js";
import {
  createVersionRefresher,
  createWindowShownHandler,
  loadVersionCache,
  mergeReleases,
  platformFromUserAgent,
  readCappedText,
  refreshManifests,
  saveVersionCache,
} from "./refresh.js";
import { detectInstalled, loadInstalledCache, saveInstalledCache } from "./installed.js";
import { createInstaller, oneAtATime } from "./install.js";
import { copiesElsewhereNotice } from "./elsewhere.js";
import { createChangelogs } from "./changelog.js";
import { createNewsFeed } from "./news.js";
import { createAutoUpdateTrigger, readAutoUpdate, saveAutoUpdate, startAutoUpdates } from "./autoupdate.js";
import { createSpeedTest, measureLineSpeed } from "./speedtest.js";
import { createBadgeSync, drawOverlay } from "./badge.js";
import { createLauncherUpdates, launcherUpdateNotice } from "./selfupdate.js";

const MAX_MANIFEST_BYTES = 1_000_000; // NOV-002: cap what is read from the network.
const invoke = window.__TAURI__?.core.invoke ?? (async () => {});
const listen = window.__TAURI__?.event.listen ?? (async () => () => {});
const main = document.getElementById("main");
const search = document.getElementById("search");
const toast = document.getElementById("toast");
const updateCount = document.getElementById("update-count");
const themeButtons = document.querySelectorAll(".theme-btn");
const launcherNotice = document.getElementById("launcher-update");
const storage = openStorage();
const state = { view: "apps", filter: "all", query: "", newsFilter: "all" };
const topbar = document.getElementById("topbar");
const platform = platformFromUserAgent(navigator.userAgent); // Launch needs this OS's launch id.
let versions = loadVersionCache(storage);
let installed = loadInstalledCache(storage);
// Opening page: Home when at least one app is installed, otherwise All apps.
if (Object.keys(installed).length > 0) state.view = "home";
// The first lookup of installed apps and latest versions runs after first
// paint; until it ends the Downloads & Updates page says it is checking.
let checking = true;
let checkedAt = null;
let checkFailed = false;
// Slugs whose installed and latest version the last check both read, and the
// download size and release date read from the manifests (not cached).
let verified = [];
let releases = {};
// Nothing is listened to or asked of the shell until Install is pressed.
// A download that starts cancels a running speed test, so the two never compete.
// Once none is active, a speed test deferred by it runs (a no-op while cached).
const installer = createInstaller({
  invoke,
  listen,
  onChange: () => {
    if (hasActiveInstall(installer.states())) speedTest.stop();
    else speedTest.check();
    render();
  },
  // After a first install, a copy run by hand from another folder is pointed
  // out, after the card has switched to the installed app (not awaited).
  onInstalled: async (slug, { update } = {}) => {
    await detectLater();
    if (!update) showCopiesElsewhere(slug);
  },
});

// Long enough to read a path.
const ELSEWHERE_TOAST_MS = 12_000;

async function showCopiesElsewhere(slug) {
  const product = catalog.products.find((p) => p.slug === slug);
  if (!product) return;
  const notice = await copiesElsewhereNotice({ invoke, product });
  if (notice) showToast(notice, ELSEWHERE_TOAST_MS);
}
// Release notes are read only when View Changelog is pressed or Home is shown.
const changelogs = createChangelogs({ invoke, onChange: () => render() });
// GitHub releases are read only when the News & Changelog page is shown.
const news = createNewsFeed({ invoke, onChange: () => render() });
// The idle Bandwidth figure (NOV-145): a Cloudflare speed test, cached for 10
// minutes (SPEED_TEST_CACHE_MS). It is checked after first paint, when Downloads
// & Updates is opened, and every minute while that page is shown; a check tests
// again only once the cached figure has expired, and never during a download.
const speedTest = createSpeedTest({
  measure: ({ signal }) => measureLineSpeed({ fetch: (url, init) => fetch(url, init), signal }),
  isOnline: () => navigator.onLine,
  busy: () => hasActiveInstall(installer.states()),
  onChange: () => render(),
});
const SPEED_CHECK_INTERVAL_MS = 60_000;
// The pending-update count on the taskbar (Windows) or Dock (macOS) icon
// (NOV-149): the same count as the sidebar badge, first sent once the startup
// check has ended, then on each change and again when the window comes back.
const iconBadge = createBadgeSync({
  send: (count) => {
    const size = Math.round(16 * (window.devicePixelRatio || 1));
    const icon = platform === "windows" ? drawOverlay(count, size) : null;
    return invoke("set_update_badge", { count, icon, size });
  },
  onError: (error) => console.error("novalauncher: set_update_badge failed", error),
});

// The launcher's own update (NOV-161 backend, NOV-162 UI): Settings > Launcher
// updates and the top bar notice. Nothing is asked of the shell before first paint.
const launcherUpdates = createLauncherUpdates({ invoke, listen, log: console.error, onChange: () => render() });

function openStorage() {
  try {
    localStorage.getItem("novalauncher.theme");
    return localStorage;
  } catch (error) {
    console.warn("novalauncher: localStorage unavailable, settings last for this session only", error);
    const data = new Map();
    return {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => data.set(k, String(v)),
      removeItem: (k) => data.delete(k),
    };
  }
}

// What identifies a control in the page, so it can be found again after the
// page is redrawn.
function controlSelector(el) {
  if (!el || el === main || !main.contains(el)) return null;
  const { action, slug, filter, newsFilter, nav } = el.dataset;
  if (action) return `[data-action="${action}"]${slug ? `[data-slug="${slug}"]` : ""}`;
  if (filter) return `[data-filter="${filter}"]`;
  if (newsFilter) return `[data-news-filter="${newsFilter}"]`;
  if (nav) return `[data-nav="${nav}"]`;
  if (el.name) return `[name="${el.name}"]${el.type === "radio" ? `[value="${el.value}"]` : ""}`;
  return null;
}

function render() {
  // The page is redrawn whole; the keyboard's place in it is kept.
  const focused = controlSelector(document.activeElement);
  const themeChoice = readThemeChoice(storage);
  main.innerHTML = renderView(state.view, {
    snapshot: catalog,
    state,
    versions,
    installed,
    installs: installer.states(),
    changelogs: changelogs.states(),
    news: news.states(),
    platform,
    checking,
    checkedAt,
    checkFailed,
    verified,
    releases,
    themeChoice,
    autoUpdate: readAutoUpdate(storage),
    lineSpeed: speedTest.state(),
    launcherUpdate: launcherUpdates.state(),
  });
  if (focused) main.querySelector(focused)?.focus({ preventScroll: true });
  const updates = findUpdates(catalog.products, versions, installed).length;
  updateCount.textContent = String(updates);
  updateCount.hidden = updates === 0;
  iconBadge.show(updates);
  for (const item of document.querySelectorAll(".nav-item")) {
    if (item.dataset.view === state.view) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  markThemeChoice(themeChoice, themeButtons);
  const notice = launcherUpdateNotice(launcherUpdates.state());
  launcherNotice.textContent = notice ?? "";
  launcherNotice.hidden = notice === null;
}

// Settings > Theme and the sidebar's theme buttons (NOV-159) set the same
// choice; the redraw marks it in both.
function chooseTheme(choice) {
  applyThemeChoice(choice, {
    storage,
    root: document.documentElement,
    prefersDark: matchMedia("(prefers-color-scheme: dark)").matches,
  });
  render();
}

let toastTimer;
function showToast(message, duration = 3000) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), duration);
}

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function go(view) {
  const changed = state.view !== view;
  state.view = view;
  render();
  main.scrollTop = 0;
  // The new page settles in; a redraw of the same page (render) never moves.
  if (changed && !reducedMotion.matches && main.animate) {
    main.animate(
      [
        { opacity: 0, transform: "translateY(6px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 160, easing: "ease-out" },
    );
  }
  // Home is painted first (release notes "Loading…"); its release notes are read after.
  if (view === "home") requestAnimationFrame(loadHomeNotes);
  // So is News & Changelog ("Loading releases…"); the GitHub releases are read after.
  if (view === "news") requestAnimationFrame(() => news.load(catalog.products));
  if (view === "downloads") requestAnimationFrame(() => speedTest.check());
}

// The release notes Home shows depend on this OS and the release dates read
// from the manifests, so they are read again (once each) when those arrive.
function loadHomeNotes() {
  if (state.view !== "home") return;
  latestReleaseSlugs(catalog.products, { platform, releases }).forEach((slug) => changelogs.load(slug));
}

const DOWNLOAD_CONTROLS = new Set(["pause", "resume", "cancel"]);

document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-view], [data-nav], [data-filter], [data-news-filter], [data-action], [data-theme-choice]");
  if (!target) return;
  if (target.dataset.themeChoice) return chooseTheme(target.dataset.themeChoice);
  if (target.dataset.view || target.dataset.nav) return go(target.dataset.view || target.dataset.nav);
  if (target.dataset.newsFilter) {
    state.newsFilter = target.dataset.newsFilter;
    return render();
  }
  if (target.dataset.filter) {
    state.filter = target.dataset.filter;
    return render();
  }
  // An update is an install of the latest release over the installed app: the
  // same engine, checks and card states.
  if (target.dataset.action === "install" || target.dataset.action === "update") {
    return installer.install(target.dataset.slug, { update: target.dataset.action === "update" });
  }
  // One engine run per out-of-date app; the engine skips an app already
  // running, and an app just updated waits for detection to look again.
  if (target.dataset.action === "update-all") {
    const installs = installer.states();
    for (const slug of findUpdates(catalog.products, versions, installed)) {
      if (installs[slug]?.state !== "done") installer.install(slug, { update: true });
    }
    return;
  }
  // Pause, Resume and Cancel on an active download; the engine may refuse,
  // for example once the installer runs, and says why.
  const action = target.dataset.action;
  if (DOWNLOAD_CONTROLS.has(action)) {
    return installer[action](target.dataset.slug).catch((error) => {
      console.error(`novalauncher: ${action} failed`, error);
      showToast(`Could not ${action} the download: ${error.message}`);
    });
  }
  if (target.dataset.action === "changelog") return changelogs.toggle(target.dataset.slug);
  // Launcher updates (Settings): the outcome comes back as state events; a
  // refusal (such as while a Nova app installs) only as the rejection.
  if (target.dataset.action === "launcher-check") return launcherUpdates.check();
  if (target.dataset.action === "launcher-download" || target.dataset.action === "launcher-install") {
    const install = target.dataset.action === "launcher-install";
    return (install ? launcherUpdates.install() : launcherUpdates.download()).catch((error) => {
      console.error(`novalauncher: launcher update ${install ? "install" : "download"} failed`, error);
      showToast(String(error));
    });
  }
  if (target.dataset.action === "launch") {
    invoke("launch_product", { productId: target.dataset.slug }).catch((error) => {
      console.error("novalauncher: launch_product failed", error);
      showToast(`Could not launch the app: ${error}`);
    });
  }
  if (target.dataset.action === "open-page") {
    invoke("open_product_page", { slug: target.dataset.slug }).catch((error) => {
      console.error("novalauncher: open_product_page failed", error);
      showToast(`Could not open the download page: ${error}`);
    });
  }
  if (target.dataset.action === "open-github") {
    invoke("open_github").catch((error) => {
      console.error("novalauncher: open_github failed", error);
      showToast(`Could not open GitHub: ${error}`);
    });
  }
});

// The search bar's hairline shows only once the page has scrolled.
main.addEventListener(
  "scroll",
  () => topbar.classList.toggle("scrolled", main.scrollTop > 0),
  { passive: true },
);

search.addEventListener("input", () => {
  state.query = search.value;
  if (state.view !== "apps") state.view = "apps";
  render();
});

document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    search.focus();
    search.select();
  }
});

// Search as a launcher: Enter launches the first result that can be launched,
// Escape clears the search, and a second Escape leaves the field.
search.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && state.query.trim()) {
    main.querySelector('.app-card [data-action="launch"]')?.click();
  } else if (event.key === "Escape" && search.value) {
    search.value = "";
    state.query = "";
    render();
  } else if (event.key === "Escape") {
    search.blur();
  }
});

if (platform === "mac") document.getElementById("search-key").textContent = "\u2318K";

// Background updates (Settings > Auto-update): see createAutoUpdateTrigger for when.
const autoUpdate = createAutoUpdateTrigger(() =>
  startAutoUpdates({
    enabled: readAutoUpdate(storage),
    products: catalog.products,
    versions,
    installed,
    installs: installer.states(),
    install: installer.install,
  }),
);

main.addEventListener("change", (event) => {
  if (event.target.name === "auto-update") {
    saveAutoUpdate(storage, event.target.checked);
    return autoUpdate.settingChanged();
  }
  if (event.target.name !== "theme") return;
  chooseTheme(event.target.value);
});

matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (event) => {
  if (readThemeChoice(storage) === "system") document.documentElement.dataset.theme = event.matches ? "dark" : "light";
});

async function fetchText(url) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return readCappedText(response, MAX_MANIFEST_BYTES);
}

// Resolves with whether every latest version could be read, and the slugs read.
async function refreshLater() {
  if (!platform) return { ok: true, read: [] };
  const { versions: fresh, releases: read, failed } = await refreshManifests(catalog.products, { platform, fetchText });
  if (failed.length) console.warn("novalauncher: could not check the latest version of", failed.join(", "));
  releases = mergeReleases(releases, { versions: fresh, releases: read });
  if (Object.keys(fresh).length > 0) {
    versions = { ...versions, ...fresh };
    saveVersionCache(storage, versions);
    render();
    loadHomeNotes();
  }
  return { ok: failed.length === 0, read: Object.keys(fresh) };
}

// The window only hides when closed and the launcher stays in the tray, so the
// latest versions are read at start and again, at most every 15 minutes, when
// the window comes back (NOV-106; see createWindowShownHandler).
const versionRefresher = createVersionRefresher(refreshLater);

// Installed apps are looked up after first paint (the cached result is in the
// first frame) and again each time the window comes back, as an app may have
// been installed or removed meanwhile. Only one lookup runs at a time; an ask
// made during a lookup (such as after an install) runs once it ends.
const detectLater = oneAtATime(async () => {
  const programs = await invoke("installed_programs");
  if (!Array.isArray(programs)) return; // Not running in the shell: keep the cache.
  const fresh = detectInstalled(catalog.products, programs, platform);
  if (JSON.stringify(fresh) === JSON.stringify(installed)) return;
  installed = fresh;
  saveInstalledCache(storage, installed);
  render();
});

// Resolves true when the lookup succeeded. Each lookup, at start, on focus or
// when the window becomes visible, may start background updates.
function detectSoon() {
  return detectLater()
    .then(
      () => true,
      (error) => {
        console.error("novalauncher: installed app detection failed", error);
        return false;
      },
    )
    .then((ok) => {
      autoUpdate.detectionEnded(ok);
      return ok;
    });
}

render();
// Two frames: the first frame with the catalog has been painted.
requestAnimationFrame(() =>
  requestAnimationFrame(() => {
    invoke("first_paint").catch((error) => console.error("novalauncher: first_paint failed", error));
    const idle = window.requestIdleCallback ?? ((fn) => setTimeout(fn, 200));
    idle(() => {
      loadHomeNotes(); // Home may be the opening page; its notes are read after it is painted.
      // Never awaited: the speed test runs in the background, with a timeout.
      speedTest.check();
      // Never awaited either: the launcher's own update check (NOV-161). The
      // shell sends its result as launcher-update events.
      launcherUpdates.start();
      Promise.all([
        detectSoon(),
        versionRefresher.refreshIfStale().catch((error) => {
          console.error("novalauncher: version refresh failed", error);
          return { ok: false, read: [] };
        }),
      ]).then(([detected, refreshed]) => {
        checking = false;
        checkFailed = !detected || !refreshed.ok;
        verified = detected ? refreshed.read : [];
        checkedAt = new Date();
        render();
        iconBadge.ready();
        autoUpdate.checkEnded();
      });
    });
    // "Checked 2m ago" and "Released 3h ago" are reworded in place, so focus
    // and the page's state are kept.
    setInterval(() => {
      const now = new Date();
      for (const el of main.querySelectorAll("[data-ago]")) {
        el.textContent = `${el.dataset.agoLabel} ${timeAgo(new Date(el.dataset.ago), now)}`;
      }
    }, 30_000);
    setInterval(() => {
      if (!document.hidden && state.view === "downloads") speedTest.check();
    }, SPEED_CHECK_INTERVAL_MS);
    const refreshOnShow = createWindowShownHandler({ detect: detectSoon, versionRefresher });
    // A taskbar overlay may be lost while the window is hidden, so it is set again.
    const windowShown = () => {
      iconBadge.resend();
      refreshOnShow();
    };
    window.addEventListener("focus", windowShown);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      windowShown();
    });
  }),
);
