// Renders the Stitch screens (stitch_novasuite_app_launcher/*) as HTML strings.
// Every value from novasuite goes through esc(): text is shown as text, never
// as HTML (NOV-002 "Injection safety").
import { isNewerVersion } from "./version.js";
import { releaseBodyHtml } from "./release-body.js";
import { newsFeed, releasedRepos, shippedWithin } from "./news.js";
import { icon } from "./icons.js";
import { WINDOWS_PORTABLE_NAMES } from "./installed.js";

const PLATFORM_SHORT = { mac: "Mac", windows: "Win", linux: "Linux", web: "Web" };
const PLATFORM_FILTERS = [
  ["mac", "Mac"],
  ["windows", "Windows"],
  ["linux", "Linux"],
  ["web", "Web"],
];
const NO_LAUNCH_DATA = "novasuite has no launch data yet (NOV-002 gap G1/G2)";

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const isReleased = (p) => p.version.status !== "unreleased";

// Glyphs from novasuite src/components/brand/AppIcon.tsx, without its blur
// filters (too costly at cold start, NOV-002 G3). Drawn in the app's hue.
const GLYPHS = {
  braces: (c) =>
    `<g transform="translate(512 512) scale(1.12) translate(-512 -512)" fill="none" stroke="${c}" stroke-width="28" stroke-linecap="round" stroke-linejoin="round" opacity=".8"><path d="M 342 322 Q 296 322 296 380 L 296 486 Q 296 512 270 512 Q 296 512 296 538 L 296 644 Q 296 702 342 702"/><path d="M 682 322 Q 728 322 728 380 L 728 486 Q 728 512 754 512 Q 728 512 728 538 L 728 644 Q 728 702 682 702"/></g>`,
  viewfinder: (c) =>
    `<g fill="none" stroke="${c}" stroke-width="30" stroke-linecap="round" stroke-linejoin="round" opacity=".85"><path d="M250 340 V250 H340"/><path d="M750 250 H774 V340"/><path d="M250 684 V774 H340"/><path d="M684 774 H774 V684"/></g>`,
  magnifier: (c) =>
    `<g fill="none" stroke="${c}" stroke-width="30" stroke-linecap="round" opacity=".85"><circle cx="764" cy="694" r="52"/><path d="M802 732 L846 776"/></g>`,
  branch: (c) =>
    `<g fill="none" stroke="${c}" stroke-linecap="round" opacity=".85"><path d="M268 742 C 320 700, 360 650, 380 590" stroke-width="30"/><circle cx="244" cy="764" r="36" stroke-width="24"/><path d="M644 470 C 700 490, 744 540, 762 600" stroke-width="30"/><circle cx="776" cy="634" r="36" stroke-width="24"/></g>`,
  clipboard: (c) =>
    `<g fill="none" stroke="${c}" stroke-width="30" stroke-linecap="round" stroke-linejoin="round" opacity=".85"><path d="M296 410 V764 Q296 808 340 808 H684 Q728 808 728 764 V410"/><rect x="452" y="200" width="120" height="50" rx="25"/></g>`,
  diacritic: (c) =>
    `<g opacity=".9"><path d="M362 232 L418 186 L474 232" fill="none" stroke="${c}" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/><circle cx="512" cy="820" r="26" fill="${c}"/></g>`,
  pulse: (c) =>
    `<path d="M200 822 H384 L424 772 L474 872 L524 792 L558 822 H824" fill="none" stroke="${c}" stroke-width="28" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>`,
  wire: (c) =>
    `<g transform="translate(512 515) scale(.88) translate(-512 -515)" fill="none" stroke="${c}" stroke-linecap="round" opacity=".85"><path d="M188 515L340 515" stroke-width="34"/><path d="M684 515L836 515" stroke-width="34"/><circle cx="150" cy="515" r="38" stroke-width="26"/><circle cx="874" cy="515" r="38" stroke-width="26"/></g>`,
  cloud: (c) =>
    `<path d="M300 820 H730 C790 820 820 780 820 735 C820 690 785 655 740 655 C735 590 680 545 615 550 C585 500 530 470 470 480 C400 490 355 545 352 610 C290 610 240 655 240 715 C240 775 270 820 300 820 Z" fill="none" stroke="${c}" stroke-width="28" stroke-linejoin="round" opacity=".75"/>`,
  document: (c) =>
    `<g fill="none" stroke="${c}" stroke-width="28" stroke-linecap="round" stroke-linejoin="round" opacity=".85"><path d="M220 820 H440 Q462 820 462 798 V492 L370 410 H220 Q196 410 196 434 V798 Q196 820 220 820 Z"/><path d="M370 410 L370 492 L462 492"/><path d="M240 582 H440"/><path d="M240 634 H440"/><path d="M240 686 H340"/></g>`,
};

function renderIcon(p) {
  const glyph = p.icon.glyph && Object.hasOwn(GLYPHS, p.icon.glyph) ? GLYPHS[p.icon.glyph] : null;
  if (!glyph) {
    const letter = p.icon.monogram ?? p.name.charAt(0).toUpperCase();
    return `<span class="app-icon monogram" aria-hidden="true">${esc(letter)}</span>`;
  }
  const h = p.icon.hue;
  return (
    `<svg class="app-icon" data-glyph="${esc(p.icon.glyph)}" viewBox="80 80 864 864" aria-hidden="true">` +
    `<rect x="100" y="100" width="824" height="824" rx="190" fill="${esc(h.tile)}"/>` +
    glyph(esc(h.c300)) +
    `<path d="M418 700L418 330L606 700L606 330" fill="none" stroke="${esc(h.g1)}" stroke-width="80" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`
  );
}

function status(p) {
  if (p.version.status === "unreleased") return "In development";
  if (p.version.status === "unavailable") return "Version unavailable";
  return "Available";
}

// Status tags (DESIGN.md, Tags): green Installed, blue Update, neutral Coming
// soon. The version is shown beside them, not inside them.
const installedTag = `<span class="status-pill installed">Installed</span>`;
const updateTag = `<span class="status-pill update">Update</span>`;
const comingSoonTag = `<span class="status-pill neutral">Coming soon</span>`;

// A version under the tags; `title` is the tooltip (folder or old version).
const cardVersion = (version, title, extra = "") =>
  `<span class="card-version mono${extra}"${title ? ` title="${esc(title)}"` : ""}>v${esc(version)}</span>`;

const INSTALL_STEPS = {
  starting: "Starting",
  downloading: "Downloading",
  paused: "Paused",
  verifying: "Verifying",
  installing: "Installing",
};
const MAX_ERROR_CHARS = 120;

const shorten = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

// How an install is worded and which button starts it: a first install, or an
// update of an installed app (the same install engine runs for both).
const INSTALL = { action: "install", style: "btn-primary", doing: "Installing", done: "Installed", failed: "Install failed" };
const UPDATE = { action: "update", style: "btn-update", doing: "Updating", done: "Updated", failed: "Update failed" };

// Install and Update download a release (the design's download icon); Retry passes "rotate".
const installButton = (slug, label, verb = INSTALL, iconName = "download") =>
  `<button class="btn ${verb.style}" type="button" data-action="${verb.action}" data-slug="${esc(slug)}">${icon(iconName)}${label}</button>`;

// Install state from install.js, in two parts: what goes in the card's
// progress block (bar and step, or the error) and its one action.
function installParts(p, install, verb = INSTALL) {
  if (install?.state === "done") return ["", `<span class="install-status success" role="status">${verb.done}</span>`];
  if (install?.state === "error") {
    const blocked = install.kind === BLOCKED_BY_SECURITY;
    const message = blocked ? blockedBySecurityText(install.exitCode) : install.message;
    const shown = blocked ? message : shorten(message, MAX_ERROR_CHARS);
    return [
      `<span class="install-status error" role="alert" title="${esc(`${verb.failed}: ${message}`)}">${verb.failed}: ${esc(shown)}</span>`,
      installButton(p.slug, "Retry", verb, "rotate"),
    ];
  }
  if (isInProgress(install)) return [progressBar(p, install, verb), busyButton(verb)];
  return ["", installButton(p.slug, "Install")];
}

// Both parts in one place, for the Downloads & updates cards.
const installAction = (p, install, verb = INSTALL) => installParts(p, install, verb).join("");

// NOV-205: an installer that ended with 0xC0000005 was probably stopped by
// Windows security software. The card says so, without claiming certainty,
// and how to go on; this text is shown in full, as the steps matter.
const blockedBySecurityText = (exitCode) =>
  `Windows security software (SmartScreen or Defender antimalware, file reputation) probably blocked the installer (exit code ${exitCode}). ` +
  "Check Windows Security > Protection history and allow the file, or download the installer and run it yourself.";
const BLOCKED_BY_SECURITY = "blocked-by-security";

// Loading: the variant's own button, a spinner for its icon and the -ing
// label; disabled, so it cannot be pressed twice.
const busyButton = (verb, label = `${verb.doing}…`) =>
  `<button class="btn ${verb.style}" type="button" disabled aria-busy="true"><span class="spinner" aria-hidden="true"></span>${label}</button>`;

// "14.2 MB / 21.0 MB", or "14.2 MB" when the size is unknown (NOV-103 bytes).
function bytesText(install) {
  if (!Number.isFinite(install.downloadedBytes)) return "";
  // Bytes done round down to 0 KB at the start; sizeText's 1 KB minimum is for file sizes.
  const done = install.downloadedBytes < 500 ? "0 KB" : sizeText(install.downloadedBytes);
  return Number.isFinite(install.totalBytes) ? `${done} / ${sizeText(install.totalBytes)}` : done;
}

// The bar and the step, with the bytes done when the engine reports them.
function progressBar(p, install, verb) {
  const known = Number.isInteger(install.percent);
  const step = INSTALL_STEPS[install.state];
  const bytes = bytesText(install);
  const label = (known ? `${step} ${install.percent}%` : `${step}…`) + (bytes ? ` · ${bytes}` : "");
  return (
    `<progress class="install-progress" max="100"${known ? ` value="${install.percent}"` : ""} aria-label="${esc(`${verb.doing} ${p.name}`)}"></progress>` +
    `<span class="install-status" role="status">${label}</span>`
  );
}

const isInProgress = (install) => Boolean(install) && Object.hasOwn(INSTALL_STEPS, install.state);

// launch_product (src-tauri/src/launch) needs this OS's id from novasuite, or,
// for a portable Windows app, starts the program the launcher installed.
function canLaunch(p, platform) {
  if (p.launch.status !== "known") return false;
  if (platform === "windows") return Boolean(p.launch.windows?.appId) || Object.hasOwn(WINDOWS_PORTABLE_NAMES, p.slug);
  if (platform === "mac") return Boolean(p.launch.mac?.bundleId);
  return false;
}

// For an installed app the engine's state shows while it runs and until
// detection looks again ("done"); a failure shows only while it still applies:
// an update that failed and the app is still out of date.
const installStateApplies = (install, outdated) =>
  isInProgress(install) || install.state === "done" || (install.state === "error" && install.update && outdated);

const own = (map, slug) => (Object.hasOwn(map, slug) ? map[slug] : null);

// Installed, released, and the catalog has a newer version than the one installed.
const isOutdated = (p, versions, installed) =>
  Boolean(own(installed, p.slug)) && isReleased(p) && isNewerVersion(own(versions, p.slug), installed[p.slug].version);

// Slugs of the installed apps an update is available for, in catalog order.
export function findUpdates(products, versions, installed) {
  return products.filter((p) => isOutdated(p, versions, installed)).map((p) => p.slug);
}

// App card (DESIGN.md, App card): icon, name and tagline, tags over the
// version beside them; the description; the progress block while installing;
// platforms and the one action.
function renderCard(p, versions, installed, installs, platform) {
  const app = own(installed, p.slug);
  const released = isReleased(p);
  const latest = own(versions, p.slug);
  const outdated = isOutdated(p, versions, installed);
  const install = own(installs, p.slug);
  const busy = isInProgress(install);
  // A coming-soon app's tag says it; a catalog badge such as "Soon" would repeat it.
  const badge = p.badge && released ? `<span class="chip chip-badge">${esc(p.badge)}</span>` : "";
  const noLaunch =
    p.launch.status === "missing" && !app
      ? `<span class="no-launch" title="${esc(NO_LAUNCH_DATA)}">No launch data</span>`
      : "";
  let tag = "";
  let version = "";
  let progress = "";
  let action = "";
  if (!released) {
    tag = comingSoonTag;
    action = notifyButton(p);
  } else if (!app) {
    [progress, action] = installParts(p, install);
    if (latest) version = cardVersion(latest, busy ? "" : "Latest version");
    else if (p.version.status === "unavailable") version = `<span class="card-version muted">${status(p)}</span>`;
  } else {
    const where = app.location ? `Installed in ${app.location}` : "";
    if (install && installStateApplies(install, outdated)) {
      // Worded by what the user started: a just-detected first install still says Installed.
      [progress, action] = installParts(p, install, install.update ? UPDATE : INSTALL);
    } else if (outdated) {
      action = installButton(p.slug, "Update", UPDATE);
    } else if (canLaunch(p, platform)) {
      action = `<button class="btn btn-primary" type="button" data-action="launch" data-slug="${esc(p.slug)}">${icon("play")}Launch</button>`;
    }
    if (busy && outdated) version = cardVersion(latest, "");
    else if (outdated) {
      tag = updateTag;
      version = cardVersion(latest, `Installed v${app.version}${app.location ? ` in ${app.location}` : ""}`, " new");
    } else if (!busy) {
      tag = installedTag;
      if (app.version) version = cardVersion(app.version, where);
    }
  }
  const meta = badge || tag || version ? `<div class="card-meta"><div class="pills">${badge}${tag}</div>${version}</div>` : "";
  return (
    `<article class="app-card${released ? "" : " upcoming"}" data-slug="${esc(p.slug)}">` +
    `<div class="card-top">${renderIcon(p)}<div class="card-title"><h3 title="${esc(p.name)}">${esc(p.name)}</h3>` +
    `<span class="blurb" title="${esc(p.blurb)}">${esc(p.blurb)}</span></div>${meta}</div>` +
    `<p class="short">${esc(p.short)}</p>` +
    (progress ? `<div class="card-progress">${progress}</div>` : "") +
    `<div class="card-foot"><span class="platforms">${esc(p.platforms.map((x) => PLATFORM_SHORT[x] ?? x).join(" · "))}</span>${noLaunch}${action}</div>` +
    `</article>`
  );
}

// The launcher cannot send a subscription, so Notify me opens the app's
// novasuite page. Secondary wherever it appears.
const notifyButton = (p) =>
  `<button class="btn btn-secondary" type="button" data-action="open-page" data-slug="${esc(p.slug)}" title="${esc(`Opens the ${p.name} page on novasuite`)}">${icon("bell")}Notify me</button>`;

function matches(p, { filter, query }, installed) {
  const q = query.trim().toLowerCase();
  if (q && ![p.name, p.blurb, p.short].some((text) => text.toLowerCase().includes(q))) return false;
  if (filter === "all") return true;
  if (filter === "installed") return Object.hasOwn(installed, p.slug);
  if (PLATFORM_FILTERS.some(([id]) => id === filter)) return p.platforms.includes(filter);
  return p.group === filter;
}

function summaryLine(products) {
  const ready = products.filter(isReleased).length;
  return `${products.length} apps, one family. ${ready} ready to download, ${products.length - ready} on the way.`;
}

function pill(id, label, active) {
  return `<button class="filter-pill" type="button" data-filter="${esc(id)}" aria-pressed="${active === id}">${esc(label)}</button>`;
}

function renderApps({ snapshot, state, versions, installed = {}, installs = {}, platform = null }) {
  const { groups, products } = snapshot;
  const pills = [
    pill("all", "All", state.filter),
    pill("installed", "Installed", state.filter),
    ...groups.map((g) => pill(g.id, g.title, state.filter)),
    `<span class="filter-sep" aria-hidden="true"></span>`,
    ...PLATFORM_FILTERS.map(([id, label]) => pill(id, label, state.filter)),
  ].join("");

  const sections = groups
    .map((g) => {
      const cards = products.filter((p) => p.group === g.id && matches(p, state, installed));
      if (cards.length === 0) return "";
      return (
        `<section class="app-section" data-group="${esc(g.id)}">` +
        `<div class="section-head"><div><h2>${esc(g.title)}</h2><p>${esc(g.description)}</p></div>` +
        `<span class="count">${plural(cards.length, "app")}</span></div>` +
        `<div class="card-grid">${cards.map((p) => renderCard(p, versions, installed, installs, platform)).join("")}</div></section>`
      );
    })
    .join("");

  let empty = "";
  if (!sections) {
    empty =
      state.filter === "installed" && Object.keys(installed).length === 0
        ?`<div class="empty-state">No installed Nova apps were found on this computer.</div>`
        : `<div class="empty-state">No apps match this filter or search.</div>`;
  }

  return (
    `<section class="page-head"><div><h1>All apps</h1><p class="lead">${esc(summaryLine(products))}</p></div></section>` +
    `<div class="filter-bar" role="toolbar" aria-label="Filter apps">${pills}</div>` +
    sections +
    empty +
    footer()
  );
}

function footer() {
  return `<footer class="app-footer"><span>© 2026 Nova Suite · Open source · More tools at coding4pizza.com</span><span>Made by NOVAPIZZA</span></footer>`;
}

// The two products the Home design's What's New card names (NOV-113).
export const WHATS_NEW = ["novafinder", "novaproxy"];

// The three release notes the Home design's Latest Release Notes shows (NOV-126).
const LATEST_NOTES = ["novaproxy", "novafinder", "nmtr"];

const hasReleaseOn = (p, platform) => isReleased(p) && Boolean(p.version.manifests?.[platform]);

// The design's products when each has a release on this platform (or the
// platform is unknown); otherwise the `count` products with the newest release
// on this platform. Without a release date yet, the design's products come
// first, then catalog order. So What's New never shows a product this OS has no
// release of (NOV-126: NovaFinder is macOS-only).
function pickReleases(products, design, count, { platform, releases }) {
  const designed = design.map((slug) => products.find((p) => p.slug === slug)).filter(Boolean);
  if (!platform || designed.every((p) => hasReleaseOn(p, platform))) return designed;
  const date = (p) => Date.parse(own(releases, p.slug)?.releaseDate) || -Infinity;
  const rank = (p) => (LATEST_NOTES.includes(p.slug) ? LATEST_NOTES.indexOf(p.slug) : LATEST_NOTES.length);
  return products
    .filter((p) => hasReleaseOn(p, platform))
    .map((p, i) => ({ p, i }))
    .sort((a, b) => date(b.p) - date(a.p) || rank(a.p) - rank(b.p) || a.i - b.i)
    .slice(0, count)
    .map(({ p }) => p);
}

// The products whose release notes Home shows; main.js reads these after Home is painted.
export function latestReleaseSlugs(products, { platform = null, releases = {} } = {}) {
  return pickReleases(products, LATEST_NOTES, LATEST_NOTES.length, { platform, releases }).map((p) => p.slug);
}

// The coming-soon product the Home design shows a preview card for.
const COMING_SOON = "cirrus";

// What's New: each product with its badge, latest version and description.
function whatsNewCard(products, versions) {
  const items = products
    .map((p) => {
      const badge = p.badge ? `<span class="chip chip-badge">${esc(p.badge)}</span>` : "";
      const latest = own(versions, p.slug);
      const version = latest ? `<span class="home-version mono">v${esc(latest)}</span>` : "";
      return (
        `<div class="home-release" data-slug="${esc(p.slug)}"><div class="home-release-top"><strong>${esc(p.name)}</strong>${badge}${version}</div>` +
        `<p>${esc(p.blurb)} ${esc(p.short)}</p></div>`
      );
    })
    .join("");
  return (
    `<aside class="home-news" aria-labelledby="home-news-title"><div class="home-news-head"><h2 id="home-news-title">What&#39;s new</h2>` +
    `<span class="home-count">${plural(products.length, "release")}</span></div>${items}</aside>`
  );
}

// Latest Release Notes: the release notes of each What's New product, read
// after Home is painted (changelog.js load); the product page when they cannot be read.
function releaseNote(p, { groups, versions, changelogs, releases, now }) {
  const changelog = own(changelogs, p.slug);
  const version = changelog?.version ?? own(versions, p.slug);
  const group = groups.find((g) => g.id === p.group);
  const date = own(releases, p.slug)?.releaseDate;
  const pageButton =
    changelog?.state === "error"
      ? `<button class="btn btn-secondary" type="button" data-action="open-page" data-slug="${esc(p.slug)}">${icon("external")}Open ${esc(p.name)} page</button>`
      : "";
  return (
    `<article class="home-note" data-slug="${esc(p.slug)}"><div class="home-note-head"><strong>${esc(p.name)}${version ? ` v${esc(version)}` : ""}</strong>` +
    `${group ? `<span class="chip">${esc(group.title)}</span>` : ""}${date ? agoText("Released", new Date(date), now) : ""}</div>` +
    `<div class="dl-changelog">${releaseNotesBody(changelog)}${pageButton}</div></article>`
  );
}

// The Nova Cirrus preview, with the same Notify me as its card.
function comingSoonCard(p) {
  return (
    `<aside class="home-cirrus" data-slug="${esc(p.slug)}"><div class="home-cirrus-head">${renderIcon(p)}<strong>${esc(p.name)}</strong>` +
    `${comingSoonTag}</div><h3>${esc(p.blurb)}</h3><p>${esc(p.short)}</p>` +
    `<div class="home-cirrus-foot"><span class="home-status">${esc(status(p))}</span>${notifyButton(p)}</div></aside>`
  );
}

// Quick Launch: the installed apps this OS can launch (installed.js lookup),
// with the All Apps card's launch action. checking: the first lookup after
// start has not ended, so an empty cache does not yet mean nothing is installed.
function quickLaunch(products, { installed, platform, checking }) {
  const apps = products.filter((p) => own(installed, p.slug) && canLaunch(p, platform));
  let row = `<div class="card-grid">${apps.map((p) => launchCard(p, installed[p.slug])).join("")}</div>`;
  if (!apps.length && checking) row = `<div class="empty-state">Looking for installed apps…</div>`;
  else if (!apps.length) {
    row =
      `<div class="empty-state">No installed Nova apps were found on this computer. ` +
      `<button class="btn btn-secondary" type="button" data-nav="apps">${icon("grid")}Browse all apps</button></div>`;
  }
  return (
    `<section class="app-section" data-section="quick-launch"><div class="section-head"><h2>Quick launch</h2></div>` +
    `${row}</section>`
  );
}

function launchCard(p, app) {
  const version = app.version ? `<span class="home-version mono">v${esc(app.version)}</span>` : "";
  return (
    `<article class="home-launch" data-slug="${esc(p.slug)}"><div class="card-top">${renderIcon(p)}${version}</div>` +
    `<h3 title="${esc(p.name)}">${esc(p.name)}</h3><p>${esc(p.blurb)} ${esc(p.short)}</p>` +
    `<button class="btn btn-primary" type="button" data-action="launch" data-slug="${esc(p.slug)}">${icon("play")}Launch</button></article>`
  );
}

function renderHome({
  snapshot,
  versions = {},
  installed = {},
  platform = null,
  checking = false,
  changelogs = {},
  releases = {},
  now = new Date(),
}) {
  const { products, groups } = snapshot;
  const ready = products.filter(isReleased).length;
  const featured = pickReleases(products, WHATS_NEW, WHATS_NEW.length, { platform, releases });
  const notes = latestReleaseSlugs(products, { platform, releases }).map((slug) => products.find((p) => p.slug === slug));
  const cirrus = products.find((p) => p.slug === COMING_SOON && !isReleased(p));
  // A launcher opens on what can be launched: Quick launch leads, then what is
  // new, and the suite's introduction closes the page as a short band.
  return (
    `<h1 class="visually-hidden">Home</h1>` +
    quickLaunch(products, { installed, platform, checking }) +
    `<section class="app-section" data-section="home-releases"><div class="section-head"><h2>Recently updated</h2></div><div class="home-split">` +
    `<div class="home-notes"><h3>Latest release notes</h3>${notes.map((p) => releaseNote(p, { groups, versions, changelogs, releases, now })).join("")}</div>` +
    `<div class="home-side">${whatsNewCard(featured, versions)}${cirrus ? comingSoonCard(cirrus) : ""}</div></div></section>` +
    `<section class="home-band"><div class="home-band-text"><h2>Small tools. Rising stars.</h2>` +
    `<p>Nova Suite is a family of desktop apps for developers and everyday work. Each one does a single job well.</p></div>` +
    `<div class="hero-stats"><div><strong>${products.length}</strong> <span>apps</span></div>` +
    `<div><strong>${ready}</strong> <span>ready to download</span></div>` +
    `<div><strong class="home-open">100%</strong> <span>open source</span></div></div>` +
    `<div class="hero-actions"><button class="btn btn-primary" type="button" data-nav="apps">${icon("grid")}Explore the apps</button>` +
    `<button class="btn btn-secondary" type="button" data-action="open-github">${icon("star")}Star on GitHub</button></div></section>` +
    footer()
  );
}

// Updating one app is the Update variant here too; the engine and its states are the card's.
const PAGE_UPDATE = UPDATE;

const clock = (date) => [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");

function sectionHead(title, count) {
  return `<div class="section-head"><h2>${title}</h2><span class="count">${count}</span></div>`;
}

function versionText(version) {
  return version ? `v${esc(version)}` : "Version unknown";
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// How long before `now` a time was, worded like the design ("2m ago").
export function timeAgo(date, now) {
  const elapsed = now.getTime() - date.getTime();
  if (elapsed < MINUTE) return "just now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h ago`;
  if (elapsed < 2 * DAY) return "yesterday";
  return `${Math.floor(elapsed / DAY)}d ago`;
}

// "Checked 2m ago": main.js rewords every [data-ago] as time passes.
function agoText(label, date, now) {
  return `<span class="dl-ago" data-ago="${date.toISOString()}" data-ago-label="${label}">${label} ${timeAgo(date, now)}</span>`;
}

// Bytes as the design shows them: "228 KB", "18.4 MB".
function sizeText(bytes) {
  return bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

const speedText = (bytesPerSecond) =>
  bytesPerSecond < 1000 ? `${Math.round(bytesPerSecond)} B/s` : `${sizeText(bytesPerSecond)}/s`;

// "~2s remaining", from the bytes left and the speed over the last second.
function timeLeft(install) {
  const { downloadedBytes, totalBytes, bytesPerSecond } = install;
  if (install.state !== "downloading" || !Number.isFinite(totalBytes) || !Number.isFinite(downloadedBytes)) return "";
  if (!(bytesPerSecond > 0)) return "";
  const seconds = Math.ceil(Math.max(0, totalBytes - downloadedBytes) / bytesPerSecond);
  if (seconds < 60) return `~${seconds}s remaining`;
  if (seconds < 3600) return `~${Math.ceil(seconds / 60)}m remaining`;
  return `~${Math.ceil(seconds / 3600)}h remaining`;
}

// The OS the engine downloads for (it installs only on Windows and macOS).
const PLATFORM_NAMES = { windows: "Windows", mac: "macOS" };

// The design's throughput sparkline: the last speeds, highest at the top.
function sparkline(speeds) {
  if (!Array.isArray(speeds) || speeds.length < 2) return "";
  const max = Math.max(...speeds);
  const point = (speed, i) => {
    const x = 1 + (i * 94) / (speeds.length - 1);
    const y = 15 - (max > 0 ? (speed / max) * 13 : 0);
    return `${+x.toFixed(1)} ${+y.toFixed(1)}`;
  };
  const path = speeds.map((speed, i) => `${i ? "L" : "M"}${point(speed, i)}`).join("");
  return `<svg class="dl-spark" viewBox="0 0 96 16" aria-hidden="true"><path d="${path}"/></svg>`;
}

// Pause or Resume, and Cancel, while the engine accepts them: until the
// download is over. From then on the installer must finish (NOV-103).
function downloadControls(slug, install, verb) {
  const button = (action, label, iconName) =>
    `<button class="btn btn-secondary" type="button" data-action="${action}" data-slug="${esc(slug)}">${icon(iconName)}${label}</button>`;
  if (install.state !== "downloading" && install.state !== "paused") return busyButton(verb);
  return (
    (install.state === "paused" ? button("resume", "Resume", "play") : button("pause", "Pause", "pause")) +
    `<button class="btn dl-cancel" type="button" data-action="cancel" data-slug="${esc(slug)}" aria-label="Cancel download">${icon("close")}</button>`
  );
}

function activeRow(p, install, latest, platform) {
  const verb = install.update ? UPDATE : INSTALL;
  const eta = timeLeft(install);
  const platformName = own(PLATFORM_NAMES, platform);
  return (
    `<div class="dl-active" data-slug="${esc(p.slug)}">${renderIcon(p)}` +
    `<div class="row-text"><strong>${esc(p.name)}${latest ? ` v${esc(latest)}` : ""}</strong><span class="muted">${esc(p.short)}</span></div>` +
    `<div class="dl-progress">${progressBar(p, install, verb)}${eta ? `<span class="dl-eta">${eta}</span>` : ""}` +
    `<div class="dl-progress-foot">${platformName ? `<span class="dl-platform">${platformName}</span>` : ""}${sparkline(install.speeds)}</div></div>` +
    `<div class="dl-controls">${downloadControls(p.slug, install, verb)}</div></div>`
  );
}

// "Bandwidth: 4.8 MB/s": the speeds the engine reports for the running downloads
// added up. While none is known (nothing downloading, paused, first second), the
// cached Cloudflare speed test from speedtest.js (NOV-145): "52.3 MB/s (speed
// test)", "(speed test, stale)" after a failed re-test, "Testing…", "Offline" or
// "Unavailable". "--" only when no speed test state is given.
function bandwidth(installs, lineSpeed) {
  const speeds = installs.filter((i) => i.state === "downloading" && Number.isFinite(i.bytesPerSecond)).map((i) => i.bytesPerSecond);
  if (speeds.length) return `Bandwidth: ${speedText(speeds.reduce((a, b) => a + b, 0))}`;
  return `Bandwidth: ${lineSpeedText(lineSpeed, installs.length > 0)}`;
}

// downloading: an install or update is active, so no speed test is started
// (or a running one was cancelled) until it ends.
function lineSpeedText(lineSpeed, downloading) {
  if (!lineSpeed) return "--";
  if (Number.isFinite(lineSpeed.bytesPerSecond)) {
    return `${speedText(lineSpeed.bytesPerSecond)} (speed test${lineSpeed.status === "failed" ? ", stale" : ""})`;
  }
  if (lineSpeed.status === "failed") return lineSpeed.offline ? "Offline" : "Unavailable";
  if (lineSpeed.status === "pending" && downloading) return "Waiting for downloads";
  return "Testing…";
}

// Whether an install or update is running or paused: no speed test then (NOV-145).
export const hasActiveInstall = (installs) => Object.values(installs).some(isInProgress);

// View Changelog and, while open, the release notes from changelog.js.
function changelogButton(slug, changelog) {
  return `<button class="btn btn-secondary" type="button" data-action="changelog" data-slug="${esc(slug)}" aria-expanded="${Boolean(changelog?.open)}">${icon("list")}View changelog</button>`;
}

function changelogPanel(changelog) {
  if (!changelog?.open) return "";
  const head = `<p class="dl-changelog-head">Release notes${changelog.version ? ` · v${esc(changelog.version)}` : ""}</p>`;
  return `<div class="dl-changelog">${head}${releaseNotesBody(changelog)}</div>`;
}

// The release notes from changelog.js, also shown on Home (NOV-113); loading
// until they are read.
function releaseNotesBody(changelog) {
  let body = `<p class="muted">Loading release notes…</p>`;
  if (changelog?.state === "error") {
    body = `<p class="install-status error" role="alert">Could not read the release notes: ${esc(changelog.message)}</p>`;
  } else if (changelog?.state === "ready" && changelog.changelog) {
    // The GitHub release text (NOV-109): untrusted markdown, made safe by releaseBodyHtml.
    body = `<div class="dl-changelog-body">${releaseBodyHtml(changelog.changelog)}</div>`;
  } else if (changelog?.state === "ready") {
    const points = (changelog.notes ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^[-*•]\s+/, ""))
      .filter(Boolean);
    body = points.length
      ? `<ul>${points.map((point) => `<li>${esc(point)}</li>`).join("")}</ul>`
      : `<p class="muted">This release has no release notes.</p>`;
  }
  return body;
}

const autoUpdateSwitch = (on) =>
  `<label class="switch dl-auto"><input type="checkbox" role="switch" name="auto-update"${on ? " checked" : ""}> Auto-update apps in background</label>`;

// checking: installed apps and latest versions are still being looked up after
// first paint; until then the page shows the cached state. checkedAt: when the
// last lookup finished. checkFailed: that lookup, or part of it, failed.
// verified: slugs whose latest version that lookup read, after detection
// succeeded; a row is marked checked only if its installed version is known too.
// releases: download size and release date per slug, from the manifests.
// autoUpdate: the Settings switch, also shown here; its updates run as Active Downloads.
// An update the engine has not started on yet ("starting") waits on its card as Queued,
// and is listed under Active Downloads as Starting (NOV-123).
// changelogs: View Changelog per slug, from changelog.js. platform: this OS, for the
// active downloads' platform label. lineSpeed: the speed test's state (speedtest.js),
// for the Bandwidth figure while no download reports a speed.
function renderDownloads({
  snapshot,
  versions,
  installed = {},
  installs = {},
  changelogs = {},
  platform = null,
  checking = false,
  checkedAt = null,
  checkFailed = false,
  verified = [],
  releases = {},
  autoUpdate = false,
  lineSpeed = null,
  now = new Date(),
}) {
  const released = snapshot.products.filter(isReleased);
  const updates = new Set(findUpdates(released, versions, installed));
  const isQueued = (p) => updates.has(p.slug) && own(installs, p.slug)?.state === "starting";
  const running = released.filter((p) => isInProgress(own(installs, p.slug)));
  const pending = released.filter((p) => updates.has(p.slug) && (!running.includes(p) || isQueued(p)));
  // A just-finished update waits for detection to look again; it cannot be started.
  const startable = pending.filter((p) => own(installs, p.slug)?.state !== "done" && !isQueued(p));
  const updating = released.some((p) => updates.has(p.slug) && isInProgress(own(installs, p.slug)));
  const current = snapshot.products.filter((p) => own(installed, p.slug) && !updates.has(p.slug));

  let title = "All apps up to date";
  if (updates.size) title = `${plural(updates.size, "update")} available`;
  const activeChip = running.length ? `<span class="dl-chip">${plural(running.length, "active download")}</span>` : "";
  let checked = "";
  if (checking) checked = " Checking for updates…";
  else if (checkedAt) checked = ` ${checkFailed ? "Last check failed" : "Last checked"} <span class="mono">${clock(checkedAt)}</span>`;
  let updateAll = "";
  if (startable.length) updateAll = `<button class="btn btn-primary" type="button" data-action="update-all">${icon("download-circle")}Update all</button>`;
  else if (updating) updateAll = busyButton({ style: "btn-primary" }, "Updating all…");
  const summary =
    `<section class="dl-summary"><div class="dl-summary-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 4v10m-4-4l4 4 4-4M5 19h14" /></svg></div>` +
    `<div class="dl-summary-text"><div class="dl-title-row"><h1>${title}</h1>${activeChip}</div>` +
    `<p class="muted">Keep your Nova Suite tools sharp.${checked}</p></div>${autoUpdateSwitch(autoUpdate)}${updateAll}</section>`;

  const activeRows = running.map((p) => activeRow(p, installs[p.slug], own(versions, p.slug), platform)).join("");
  const active =
    `<section class="app-section" data-section="active">${sectionHead("Active Downloads", bandwidth(running.map((p) => installs[p.slug]), lineSpeed))}` +
    (activeRows ? `<div class="dl-list">${activeRows}</div>` : `<div class="empty-state">Nothing is downloading.</div>`) +
    `</section>`;

  const pendingCards = pending
    .map((p) => {
      const install = own(installs, p.slug);
      let action = installButton(p.slug, "Update", PAGE_UPDATE);
      if (isQueued(p)) action = `<button class="btn ${PAGE_UPDATE.style}" type="button" disabled>Queued</button>`;
      else if (install && installStateApplies(install, true)) action = installAction(p, install, install.update ? PAGE_UPDATE : INSTALL);
      const release = own(releases, p.slug) ?? {};
      const size = release.size ? `<span class="dl-size">${sizeText(release.size)}</span>` : "";
      const date = release.releaseDate ? agoText("Released", new Date(release.releaseDate), now) : "";
      return (
        `<article class="dl-card" data-slug="${esc(p.slug)}"><div class="card-top">${renderIcon(p)}` +
        `<div class="card-title"><h3>${esc(p.name)}</h3><span class="blurb">${esc(p.blurb)}</span></div>${size}</div>` +
        `<div class="dl-versions"><span class="mono">${versionText(installed[p.slug].version)}</span><span aria-label="to">→</span>` +
        `<span class="mono dl-new">${versionText(versions[p.slug])}</span>${date}</div>` +
        `<p class="short">${esc(p.short)}</p><div class="card-foot">${changelogButton(p.slug, own(changelogs, p.slug))}${action}</div>` +
        `${changelogPanel(own(changelogs, p.slug))}</article>`
      );
    })
    .join("");
  const pendingSection =
    `<section class="app-section" data-section="pending">${sectionHead("Pending updates", `${startable.length} ready`)}` +
    (pendingCards ? `<div class="dl-grid">${pendingCards}</div>` : `<div class="empty-state">Every installed app is up to date.</div>`) +
    `</section>`;

  // Only an ended check whose lookups both read the app vouches for it.
  const isVerified = (p) =>
    !checking && checkedAt !== null && verified.includes(p.slug) && Boolean(installed[p.slug]?.version);
  const currentRows = current
    .map(
      (p) =>
        `<div class="dl-row" data-slug="${esc(p.slug)}">${renderIcon(p)}` +
        `<div class="row-text"><strong>${esc(p.name)}</strong><span class="muted">${esc(p.blurb)}</span></div>` +
        `<div class="dl-row-version"><span class="mono">${versionText(installed[p.slug].version)}</span>` +
        `${isVerified(p) ? agoText("Checked", checkedAt, now) : ""}</div></div>`,
    )
    .join("");
  const verifiedCount = current.filter(isVerified).length;
  const currentCount = verifiedCount ? `${plural(verifiedCount, "app")} verified` : plural(current.length, "app");
  const currentSection =
    `<section class="app-section" data-section="current">${sectionHead("Installed &amp; up to date", currentCount)}` +
    (currentRows
      ? `<div class="row-grid">${currentRows}</div>`
      : `<div class="empty-state">No installed Nova apps were found on this computer. ` +
        `<button class="btn btn-secondary" type="button" data-nav="apps">${icon("grid")}Browse all apps</button></div>`) +
    `</section>`;

  return summary + active + pendingSection + currentSection + footer();
}

// The News & Changelog page (NOV-116, Stitch nova_suite_launcher_news_changelog).
// Its tabs use data-news-filter, so they never change the All Apps filter.
const NEWS_TABS = [
  ["all", "All news"],
  ["releases", "Releases"],
  ["roadmap", "Roadmap"],
];

const newsTab = ([id, label], active) =>
  `<button class="filter-pill" type="button" data-news-filter="${id}" aria-pressed="${active === id}">${label}</button>`;

// An app's icon, name and chips, and the line under them.
function newsCardHead(p, chips, line) {
  return (
    `<div class="news-card-head">${renderIcon(p)}<div><div class="news-title"><h3>${esc(p.name)}</h3>${chips}</div>` +
    `<p class="muted">${line}</p></div></div>`
  );
}

// One GitHub release. Its text is untrusted markdown, made safe by releaseBodyHtml.
function newsVersion(release, now) {
  const date = release.publishedAt ? agoText("Released", new Date(release.publishedAt), now) : "";
  const body = release.body?.trim()
    ? `<div class="dl-changelog-body">${releaseBodyHtml(release.body)}</div>`
    : `<p class="muted">This release has no release notes.</p>`;
  return (
    `<section class="news-version" data-tag="${esc(release.tag)}">` +
    `<div class="news-title"><span class="news-tag mono">${esc(release.tag)}</span>${date}</div>${body}</section>`
  );
}

// One card per app (NOV-139) holding all its releases read, newest first.
function newsReleaseCard({ product: p, releases }, now) {
  return (
    `<article class="news-release" data-slug="${esc(p.slug)}">` +
    `${newsCardHead(p, `<span class="chip">Releases</span>`, esc(p.blurb))}${releases.map((r) => newsVersion(r, now)).join("")}</article>`
  );
}

// A repo whose releases are being read, could not be read or has none. The
// launcher opens no GitHub links, so the release link is shown as text.
function newsRepoCard(p, state) {
  const link = `<span class="news-link mono">${esc(`https://github.com/novapizza/${p.repo}/releases`)}</span>`;
  let body = `<p class="muted">Loading releases…</p>`;
  if (state?.state === "error") body = `<p class="install-status error" role="alert">Could not read the releases: ${esc(state.message)}</p>${link}`;
  else if (state?.state === "ready") body = `<p class="muted">No releases on GitHub yet.</p>${link}`;
  return `<article class="news-repo" data-slug="${esc(p.slug)}">${newsCardHead(p, "", esc(p.blurb))}${body}</article>`;
}

// A coming-soon app, with the same Notify me as its card.
function newsFeature(p) {
  return (
    `<section class="news-feature" data-slug="${esc(p.slug)}"><div class="news-title">${comingSoonTag}<span class="chip">Roadmap</span></div>` +
    `<h2>${esc(p.name)}</h2><p class="news-lead">${esc(p.blurb)}</p><p>${esc(p.short)}</p>` +
    `<div>${notifyButton(p)}</div></section>`
  );
}

// news: per slug, the releases read by news.js; nothing is read before the page is painted.
function renderNews({ snapshot, state = {}, news = {}, now = new Date() }) {
  const { products } = snapshot;
  const filter = state.newsFilter ?? "all";
  const ready = products.filter(isReleased).length;
  const feed = newsFeed(products, news);
  const shown = new Set(feed.map(({ product }) => product.slug));
  const pending = releasedRepos(products).filter((p) => !shown.has(p.slug));
  const releases =
    filter === "roadmap" ? "" : feed.map((item) => newsReleaseCard(item, now)).join("") + pending.map((p) => newsRepoCard(p, own(news, p.slug))).join("");
  const roadmap = filter === "releases" ? "" : products.filter((p) => !isReleased(p)).map(newsFeature).join("");
  const side =
    `<aside class="news-side"><div class="news-panel"><h3>Release velocity</h3>` +
    `<p><strong class="news-big">${shippedWithin(news, 30, now)}</strong> <span class="muted">shipped builds in 30 days</span></p></div>` +
    `<div class="news-panel"><h3>Suite snapshot</h3><div class="news-stats">` +
    `<div><strong>${products.length}</strong><span>Apps</span></div><div><strong class="accent">${ready}</strong><span>Ready</span></div></div>` +
    `<p>Releases are read from the novapizza organisation on GitHub.</p></div></aside>`;
  return (
    `<section class="news-head"><div><h1>News &amp; changelog</h1>` +
    `<p>Release notes and roadmap milestones across all ${products.length} Nova Suite apps.</p></div>` +
    `<div class="filter-bar" role="toolbar" aria-label="Filter news">${NEWS_TABS.map((tab) => newsTab(tab, filter)).join("")}</div></section>` +
    roadmap +
    `<div class="news-grid"><div class="news-feed">${releases}</div>${side}</div>` +
    footer()
  );
}

// The launcher's own update (NOV-162), from the shell's state payload
// (src-tauri/src/selfupdate, README "Launcher self-update"); null until the
// first state is read. Install update downloads with progress, then Restart
// to update installs and restarts. Check for updates is offered unless a
// check, download or install runs, or the build has no feed; after an error
// it is the way to try again.
const LAUNCHER_BUSY = new Set(["checking", "downloading", "installing"]);

function launcherUpdatePanel(update) {
  const state = update?.state ?? "idle";
  const version = (v) => `<span class="mono">v${esc(v)}</span>`;
  let status = `<p>Not checked yet.</p>`;
  let action = "";
  if (state === "unconfigured") status = `<p>This build of NovaLauncher has no update feed, so it cannot update itself.</p>`;
  else if (state === "checking") status = "";
  else if (state === "upToDate") status = `<p>NovaLauncher is up to date.</p>`;
  else if (state === "available") {
    status = `<p>Version ${version(update.version)} is available.</p>`;
    if (update.notes?.trim()) status += `<div class="dl-changelog-body launcher-notes">${releaseBodyHtml(update.notes)}</div>`;
    action = `<button class="btn btn-primary" type="button" data-action="launcher-download">${icon("download")}Install update</button>`;
  } else if (state === "downloading") {
    const known = Number.isInteger(update.percent);
    const bytes = bytesText(update);
    status =
      `<progress class="install-progress" max="100"${known ? ` value="${update.percent}"` : ""} aria-label="${esc(`Downloading NovaLauncher v${update.version}`)}"></progress>` +
      `<span class="install-status" role="status">Downloading ${version(update.version)}${known ? ` ${update.percent}%` : "…"}${bytes ? ` · ${bytes}` : ""}</span>`;
  } else if (state === "ready") {
    status = `<p>Version ${version(update.version)} is downloaded and checked. Restart NovaLauncher to finish the update.</p>`;
    action = `<button class="btn btn-primary" type="button" data-action="launcher-install">${icon("rotate")}Restart to update</button>`;
  } else if (state === "installing") {
    status = `<p>Installing ${version(update.version)}… NovaLauncher restarts when it is done.</p>`;
    action = busyButton({ style: "btn-primary" }, "Installing…");
  } else if (state === "error") status = `<p class="install-status error" role="alert">${esc(update.message)}</p>`;

  const check =
    state === "checking"
      ? `<button class="btn btn-secondary" type="button" data-action="launcher-check" disabled aria-busy="true"><span class="spinner" aria-hidden="true"></span>Checking…</button>`
      : `<button class="btn btn-secondary" type="button" data-action="launcher-check"${state === "unconfigured" || LAUNCHER_BUSY.has(state) ? " disabled" : ""}>${icon("rotate")}Check for updates</button>`;
  const current = update?.currentVersion ? ` ${version(update.currentVersion)}` : "";
  return (
    `<fieldset class="panel launcher-update"><legend>Launcher updates</legend>` +
    `<p>NovaLauncher${current}</p>${status}${action}${check}</fieldset>`
  );
}

function renderSettings({ themeChoice, autoUpdate = false, launcherUpdate = null }) {
  const option = (value, label) =>
    `<label class="radio"><input type="radio" name="theme" value="${value}"${themeChoice === value ? " checked" : ""}> ${label}</label>`;
  return (
    `<section class="page-head"><div><h1>Settings</h1></div></section>` +
    `<section class="settings">` +
    `<fieldset class="panel theme-choice"><legend>Theme</legend>${option("system", "Match system")}${option("light", "Light")}${option("dark", "Dark")}</fieldset>` +
    `<fieldset class="panel update-choice"><legend>Auto-update</legend>` +
    `<label class="switch"><input type="checkbox" role="switch" name="auto-update"${autoUpdate ? " checked" : ""}> Update installed apps automatically</label>` +
    `<p class="muted">After the launcher checks for updates, out-of-date apps are updated in the background, with the same checks as the Update button.</p></fieldset>` +
    `${launcherUpdatePanel(launcherUpdate)}</section>`
  );
}

const VIEWS = { home: renderHome, apps: renderApps, downloads: renderDownloads, news: renderNews, settings: renderSettings };

export function renderView(view, options) {
  return (Object.hasOwn(VIEWS, view) ? VIEWS[view] : renderApps)(options);
}
