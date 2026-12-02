# Nova Suite Launcher: design system

This document describes the visual system of the Nova Suite launcher as it is
built today. The implementation is `src/ui/app.css`; this file explains it so a
reviewer can judge it, and so new screens stay consistent with it.

The launcher is a desktop app (Tauri, Windows and macOS) that installs, updates
and opens the Nova Suite apps. Its window is a fixed sidebar on the left and a
scrolling page on the right, under a search bar. It has five pages: Home, All
Apps, Downloads & Updates, News & Changelog and Settings.

The tokens come from the Stitch designs in `stitch_novasuite_app_launcher`:
`obsidian_lavender` for the dark theme and `alabaster_lavender` for the light
theme.

## 1. Principles

1. **The launcher's job comes first.** The thing a person opens the launcher
   for (launching an installed app) is the first thing on Home, and Launch is
   the filled primary button wherever it appears.
2. **One rule per decision.** Every font, corner, colour and control state comes
   from a token. Page rules do not set raw sizes or colours.
3. **Mono means a machine produced it.** Versions, file sizes, speeds, clock
   times, release tags and URLs are set in mono. Labels, tags and captions that
   a person wrote are not.
4. **Both themes are equal.** Every rule takes its colours from theme variables,
   so a screen is never designed for one theme only.
5. **Motion answers an action.** Hover, press, page change and the toast move;
   nothing moves on its own except a download in progress. All motion is off
   when the OS asks for reduced motion.
6. **Fast first frame.** Nothing is fetched from the network to paint. Fonts are
   bundled and swap in; backgrounds are CSS gradients.

## 2. Typography

Three families, three jobs. All three are bundled in `src/ui/fonts/` (variable
WOFF2, Latin subset, SIL Open Font License, about 110 KB in total) and loaded
with `font-display: swap`.

| Family | Token | Used for | Fallback |
|---|---|---|---|
| Space Grotesk | `--font-head` | App names, headings, the brand name | Segoe UI Variable Display, system-ui |
| Inter | `--font-body` | Everything a person wrote: labels, buttons, prose, tags | Segoe UI Variable Text, system-ui |
| JetBrains Mono | `--font-mono` | Values a machine produced (see principle 3) | Cascadia Mono, Consolas |

### Type roles

Rules set type with `font: var(--font-<role>)`, never with separate size and
weight values.

| Role | Token | Spec | Where |
|---|---|---|---|
| Display | `--font-display` | Space Grotesk 700, 32/40 | Home hero heading, News roadmap feature, big figures |
| Page | `--font-page` | Space Grotesk 600, 26/34 | The one `h1` of a page |
| Section | `--font-section` | Space Grotesk 600, 20/28 | `h2` of a page section; Downloads summary title |
| Title | `--font-title` | Space Grotesk 600, 16/24 | Card, panel and row names; brand name |
| Lead | `--font-lead` | Inter 400, 15/24 | The sentence under a page title |
| Text | `--font-text` | Inter 400, 14/20 | Default body text and buttons |
| Small | `--font-small` | Inter 400, 12/18 | Secondary text, release notes, footer |
| Label | `--font-label` | Inter 500, 12/16 | Tags, pills, filter pills, captions |
| Data | `--font-data` | JetBrains Mono 500, 12/16 | Versions, sizes, speeds, times, tags, URLs |

Headings use slight negative tracking (page −0.015em, section −0.01em,
display −0.02em). The brand name uses +0.04em. No text is set in all caps.

## 3. Colour

Each theme defines the same set of variables. Rules use the variables only.

### Surfaces and text

| Token | Dark | Light | Role |
|---|---|---|---|
| `--bg` | `#141218` | `#f8f8fa` | Canvas under the background art |
| `--sidebar` | `#1c1b21` | `#f8f8fa` | Sidebar; upcoming-app cards |
| `--card` | `#26242c` | `#ffffff` | Cards and panels |
| `--card-hover` | `#302e37` | `#f4f3f7` | Hovered card; hovered nav item |
| `--chip` | `#1c1b21` | `#f4f3f7` | Tags, inputs, inset boxes |
| `--versions-bg` | `#1c1b21` | `#e9e7f0` | Version box and size tag (must differ from card and hovered card) |
| `--border` | white at 8% | `#eae8f0` | Hairline around cards and controls; carries the card edge in dark |
| `--text` | `#e6e1e9` | `#111827` | Primary text |
| `--muted` | `#cac4d1` | `#4b5563` | Secondary text on the page background |
| `--subtle` | `#aca6b6` | `#4b5563` | Secondary text on a card (app descriptions and taglines) |
| `--outline` | `#938f9a` | `#6b7280` | Tertiary text, placeholders, footer |
| `--shadow` | one soft drop | two soft layers | Card elevation |

### Accent and states

| Token | Dark | Light | Role |
|---|---|---|---|
| `--accent` | `#dfd5ff` | `#7c3aed` | Accent text: versions, "Available", highlights |
| `--btn-primary-bg` / `-text` | `#c4b5fd` / `#07060b` | `#7c3aed` / `#ffffff` | Primary button; focus ring; switch on |
| `--btn-secondary-bg` / `-text` / `-border` | `#36343a` / `#e6e1e9` / transparent | `#ffffff` / `#111827` / `#d5d1e0` | Secondary button; theme picker options |
| `--nav-active-bg` / `-text` | `#c4b5fd` / `#514483` | `#ede9fe` / `#6d28d9` | Current nav item; chosen theme option |
| `--pill-active-bg` / `-text` | `#c4b5fd` / `#514483` | `#111827` / `#ffffff` | Pressed filter pill |
| `--btn-tonal-bg` / `-text` / `-border` | `#3b3166` / `#e4dcff` / `#5b4d99` | `#ede9fe` / `#6d28d9` / `#c4b5fd` | Install button |
| `--btn-update-bg` / `-text` | `#eedb79` / `#07060b` | `#f59e0b` / `#111827` | Update button; update counter in the nav |
| `--update-bg` / `-text` / `-border` | `#37321a` / `#eedb79` / transparent | `#fffbeb` / `#b45309` / `#fde68a` | "Update · v…" tag |
| `--installed-bg` / `-text` / `-border` | `#17291f` / `#86efac` / `#24523a` | `#ecfdf5` / `#059669` / `#a7f3d0` | "Installed · v…" tag; install success |
| `--badge-bg` / `-text` | `#d1bf60` / `#594d00` | `#ede9fe` / `#6d28d9` | Product badges ("Beta"); "Coming Soon" |
| `--warn` | `#eedb79` | `#b45309` | Errors, new version number, "No launch data" |

### Background art (`--bg-art`)

Drawn in CSS, with nothing to fetch.

- **Dark:** novasuite's night sky. A violet glow (`#2b1f50`) fading to the deep
  void (`#07060b`), a faint lavender and cyan band, and two tiles of dim stars.
- **Light:** novasuite's daylight paper. A 26px dot grid, a warm amber glow
  bottom right and a faint violet glow top right.

Cards, chips and the sidebar are opaque, so the art never shows under text.
In dark the card's fill is almost the same brightness as the violet glow, so
the card's edge comes from the hairline border and the soft drop shadow, as it
does in light. `--subtle` is used only on opaque cards, where it reaches
6.5:1; text on the background keeps `--muted`.
`--text`, `--muted` and `--accent` reach at least 4.5:1 against every point of
the background in both themes; `app-css.test.js` checks this.

## 4. Shape and elevation

| Token | Value | Used for |
|---|---|---|
| `--radius-xs` | 6px | Tags, counters, the version tag, the shortcut key |
| `--radius-sm` | 8px | Controls: buttons, inputs, nav items, inset boxes |
| `--radius-md` | 12px | Cards, panels, rows, empty states, toast |
| `--radius-lg` | 16px | Feature surfaces only: Home hero, News roadmap feature |
| `--radius-pill` | 999px | Filter pills, nav counter, switch |

The bigger the surface, the bigger the corner. In both themes a card is set
apart by the hairline `--border` and `--shadow`, not by its fill alone.

## 5. Layout and spacing

- **Window:** 1280 × 820 by default, at least 900 × 600.
- **Grid:** sidebar 16.5rem, content fills the rest. The page scrolls; the
  sidebar and search bar stay fixed.
- **Search bar:** 3.5rem tall, field up to 32rem wide.
- **Page padding:** 1.5rem top, 2rem sides and bottom.
- **Rhythm:** 2rem between page sections; 1.25rem after a page header; 0.75rem
  between a section heading and its content; 0.75rem gap in every card grid.
- **Card padding:** 1.25rem (cards, panels); 2rem for the feature surfaces;
  0.75rem × 1rem for compact rows.
- **Grids:** app cards `auto-fill, minmax(15rem, 1fr)`; update cards 20rem;
  installed rows 18rem. Home and News switch from two columns to one under
  1100px.
- **Alignment:** everything is left aligned. Counts and secondary facts sit at
  the right end of their heading row.

## 6. Components

### Page header

Every page opens the same way: one `h1` (page role) and, where useful, one lead
sentence. Filter pills or tabs sit under it or to its right. No label above the
title.

### Section heading

`h2` (section role), an optional one-line description in muted text, and an
optional count tag at the right ("4 apps", "1 ready", "Bandwidth: 4.8 MB/s").

### Buttons

One height (32px minimum), one corner (sm), 0.875rem side padding, 18px icon
before the label. Four ranks:

| Rank | Class | Use |
|---|---|---|
| Primary | `.btn-primary` | The one action a surface is for: Launch, Update All, Explore the apps |
| Tonal | `.btn-tonal` | The one action that gets an app: Install (and its Retry). Clearly an action, but never mistaken for Launch |
| Secondary | `.btn-secondary` | Everything beside them: View Changelog, Pause, Star on GitHub |
| Update | `.btn-update` | "A newer version is waiting" on an app card |
| Ghost | `.btn-ghost` | A disabled state that explains itself: "Coming soon", "Installing…" |

Hover moves the fill a step toward the text colour (lighter in dark, darker in
light). Press moves the button down 1px. A button never changes rank on hover.

### Tags

Small facts about an app: status ("Installed · v0.9.2", "Update · v1.6.18"),
the latest version of an app that is not installed ("v1.0.3", in the data
font), badges, counts and group names. A not-installed app has no "Available"
tag: its Install button already says so. Label role, xs corner,
0.125rem × 0.5rem padding, never wrapped. Status tags that carry a colour use an
inset 1px outline so every tag keeps the same size.

### Filter pills

Label role, pill corner, 28px tall. Pressed uses `--pill-active-*`; the state is
`aria-pressed`.

### App card (All Apps)

Icon (40px) and status tags on top, sharing one centre line; name (title role, `--text`) with the
tagline beside it, moving under the name when both do not fit; a two-line
description (`--subtle`, a clear step below the name); a
footer with platforms on the left and the one action on the right. The name
never wraps or clips. Upcoming apps use the sidebar fill.

### Quick Launch tile (Home)

Icon, version tag, name, two-line description and a full-width primary Launch
button. It is the launcher's main object, so it is the first row on Home.

### Install progress

A 6px bar on its own line, then the step and bytes ("Downloading 42% ·
8.8 MB / 21.0 MB"), then the button. With no percent known, a band sweeps the
bar. On Downloads & Updates the row adds the time left, the platform and a
speed sparkline.

### Inputs

- **Search:** sm corner, 36px tall, icon on the left, the shortcut key shown on
  the right (Ctrl K, or ⌘K on macOS) and hidden while the field has focus. Focus
  shows the primary colour as a border and a soft 3px ring.
- **Switch:** a 32 × 18px track with a thumb, used for auto-update on both
  Settings and Downloads & Updates. On uses the primary colour.
- **Theme picker:** three options as one segmented control; the chosen one uses
  the nav-active colours.

### Feedback

- **Empty state:** a card in muted text that says what is missing and, where
  possible, offers the next step ("Browse all apps").
- **Errors:** warn colour, worded as what failed and why; the text can be
  selected and copied.
- **Toast:** bottom right, md corner, slides up 8px over 160ms, hides after 3s.

### Footer

Quiet text in the outline colour above a hairline, not a panel. The maker line
is a label, so it is set in sans, not mono.

## 7. Interaction

- **Focus:** one 2px ring in the primary colour, offset 2px, shown for the
  keyboard only (`:focus-visible`). Focus is kept when a page redraws.
- **State changes:** colour, border and shadow ease over 120ms.
- **Page change:** the new page fades in and rises 6px over 160ms. A redraw of
  the same page never animates.
- **Search as a launcher:** Ctrl/⌘ K focuses and selects the search; typing
  filters All Apps; Enter launches the first result that can be launched; Esc
  clears the search, and a second Esc leaves the field.
- **Desktop feel:** UI labels cannot be selected by dragging and images cannot
  be dragged. Release notes, links and errors can still be selected.
- **Reduced motion:** every transition and animation is off when the OS asks.

## 8. Icons

Drawn in `src/ui/icons.js` on a 24px grid in novasuite's lucide style: strokes
only, 1.6 stroke width, round caps and joins, colour from the surrounding text.
Sizes: 20px in the sidebar, 18px in buttons, 16px in the search field. App icons
are novasuite's glyphs on a coloured tile, drawn inline without blur filters.

## 9. Copy

- Capitalisation is not consistent yet: see open question 7.
- A button says what happens: Launch, Install, Update, Update All. The status
  that follows uses the same verb: Installing…, Installed, Install failed.
- Errors name what failed and why; they do not apologise.

## 10. How it is enforced

The tests in `src/ui/*.test.js` check parts of this system on every
`npm test`:

- every theme sets every variable a component uses, in both themes;
- install, download, Home and News rules use theme variables, not raw colours;
- text colours reach 4.5:1 on every point of both backgrounds;
- cards, chips and the sidebar are opaque;
- card names never wrap or clip;
- icons use the set's stroke and sizes.

## 11. Open questions for review

These are known gaps or choices worth a second opinion. None is decided.
(The dark card edge and the dark installed colour were raised in the first
review and are now fixed.)

1. **Two purples.** `--accent` (text) and `--btn-primary-bg` (fills, focus) are
   different values in the dark theme (`#dfd5ff` and `#c4b5fd`). Should they
   become one token, or is the split intended?
2. **Pressed filter pill differs by theme.** Lavender in dark, near-black in
   light. Should light use the nav-active lavender too, so the two themes behave
   the same?
3. **"100% open source" uses `--warn`.** It borrows the warning colour for
   emphasis. Should it use the accent, or a dedicated highlight token?
4. **Notify Me has two ranks.** It is secondary on Home (beside news) and
   primary on News (the only action there). Is that the right reading of the
   rank rule?
5. **Opening page.** The launcher opens on All Apps. For a launcher, opening on
   Home when at least one app is installed may be better.
6. **The toast shadow** is the one raw colour left in the stylesheet outside the
   theme blocks.
7. **Capitalisation is mixed.** Some headings and buttons use title case
   ("Pending Updates", "View Changelog", "Notify Me", "Coming Soon"), others use
   sentence case ("Developer tools", "Explore the apps", "Browse all apps").
   Group titles come from novasuite in sentence case. Proposal: sentence case
   everywhere, which means changing the launcher's own strings and their tests.
