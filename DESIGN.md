# Nova Suite Launcher: design system

This document describes the visual system of the Nova Suite launcher. The
implementation is `src/ui/app.css`; this file explains it so a reviewer can
judge it, and so new screens stay consistent with it.

The launcher is a desktop app (Tauri, Windows and macOS) that installs, updates
and opens the Nova Suite apps. Its window is a fixed sidebar on the left and a
scrolling page on the right, under a search bar. It has five pages: Home, All
apps, Downloads & updates, News & changelog and Settings.

The tokens started from the Stitch designs in `stitch_novasuite_app_launcher`
(`obsidian_lavender` for dark, `alabaster_lavender` for light) and were revised
in the December 2026 review. Section 11 records where the build departs from
the review draft and why; section 12 records the decisions on the earlier open
questions.

## 1. Principles

1. **The launcher's job comes first.** Launching an installed app is the first
   thing on Home, and Launch is a filled primary button wherever it appears.
2. **One rule per decision.** Every font, corner, colour, shadow and control
   state comes from a token. Page rules do not set raw sizes or colours.
3. **Mono means a machine produced it.** Versions, file sizes, speeds, clock
   times, release tags and URLs are set in mono. Everything a person wrote is
   set in Inter, including tags, pills, taglines and platform names.
4. **Structure stays quiet.** No eyebrow labels above titles, no numbering of
   sections, no all caps. Hierarchy comes from the type roles and spacing.
5. **Both themes are equal.** Every rule takes its colours from theme variables,
   and a component behaves the same way in both themes (same states, same
   meaning of colour).
6. **Colour carries meaning.** Green means installed or done, blue means a newer
   version is waiting, amber means caution, red means failure. The accent
   purple means "the action this surface is for" and is never a status.
7. **Motion answers an action.** Hover, press, page change and the toast move;
   nothing moves on its own except a download in progress. All motion is off
   when the OS asks for reduced motion.
8. **Fast first frame.** Nothing is fetched from the network to paint. Fonts are
   bundled and swap in; backgrounds are CSS gradients.

## 2. Typography

Three families, three jobs. All three are bundled in `src/ui/fonts/` as variable
WOFF2 with the **latin, latin-ext and vietnamese** subsets (SIL Open Font
License, about 260 KB on disk) and loaded with `font-display: swap`. Each
subset has its `unicode-range`, so only the latin files are read today: the
catalog's text is all ASCII. The other subsets cost nothing until a character
from them appears (for example a Vietnamese product description such as
NovaKey's), and then render in the design's type instead of a system
fallback.

| Family | Token | Used for | Fallback |
|---|---|---|---|
| Space Grotesk | `--font-head` | App names, headings, the brand name | Segoe UI Variable Display, system-ui |
| Inter | `--font-body` | Everything a person wrote: labels, buttons, prose, tags, pills, platforms | Segoe UI Variable Text, system-ui |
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
| Text | `--font-text` | Inter 400, 14/20 | Default body text, card descriptions, buttons |
| Small | `--font-small` | Inter 400, 12.5/18 | Taglines, platforms, release notes, footer |
| Label | `--font-label` | Inter 500, 12/16 | Tags, pills, counts, captions, keyboard keys |
| Data | `--font-data` | JetBrains Mono 500, 12/16 | Versions, sizes, speeds, times, URLs |

### Label or Data?

| Content | Role | Example |
|---|---|---|
| Version | Data | `v1.6.18`, `v1.0.3 → v1.1.0` |
| Size, speed, progress bytes | Data | `8.8 MB / 21.0 MB`, `4.8 MB/s` |
| Clock time, release date | Data | `11:33`, `2026-11-30` |
| URL | Data | `github.com/novapizza/novapad/releases` |
| Status tag | Label | Installed, Update, Coming soon |
| Badge | Label | Beta |
| Filter pill, group name | Label | Developer tools |
| Count | Label | 4 apps, 1 ready |
| Platform list | Small | Mac · Win · Linux |
| Tagline | Small | The editor |
| Brand subtitle | Small | Small tools. Rising stars. |

A string that mixes both is split: the words in Label, the value in Data
("Last checked `11:33`"). Relative times ("Released 17h ago", "Checked 2m
ago") are read as words and stay in Label.

### Casing and tracking

- **Sentence case everywhere**: headings, buttons, nav items, pills, tags
  ("Quick launch", "What's new", "View changelog", "Notify me", "Coming soon").
  Proper names keep their own casing (Nova Suite, NovaPad, GitHub).
- **No all caps.** No rule uses `text-transform: uppercase`. The brand is
  written "Nova Suite".
- Tracking: display −0.02em, page −0.015em, section −0.01em, brand +0.02em.

## 3. Colour

Each theme defines the same set of variables. Rules use the variables only;
the stylesheet has no raw colour outside the two theme blocks.

### Surfaces and text

| Token | Dark | Light | Role |
|---|---|---|---|
| `--bg` | `#100e14` | `#f8f8fa` | Canvas under the background art |
| `--sidebar` | `#16141b` | `#f3f2f7` | Sidebar; upcoming-app cards |
| `--card` | `#1e1c24` | `#ffffff` | Cards, panels, the search field |
| `--card-hover` | `#27242f` | `#faf9fc` | Hovered card |
| `--chip` | `#16141b` | `#f4f3f7` | Inset boxes, progress track |
| `--border` | `#37333f` | `#e6e3ee` | Hairline around cards and panels |
| `--border-strong` | `#4a4555` | `#d5d1e0` | Hovered card, pill outline, neutral tag, keyboard key |
| `--text` | `#f1edf6` | `#111827` | Primary text, names, headings |
| `--text-2` | `#d6d0df` | `#374151` | Descriptions, lead sentences, version values |
| `--muted` | `#a9a3b6` | `#5f6673` | Meta: platforms, counts, placeholders, footer |
| `--shadow` | none | `0 1px 2px rgb(17 24 39 / .04), 0 1px 3px rgb(17 24 39 / .06)` | Card elevation |
| `--shadow-overlay` | `0 12px 32px rgb(0 0 0 / .55), 0 0 0 1px #4a4555` | `0 12px 32px rgb(17 24 39 / .16), 0 0 0 1px #e6e3ee` | Toast, menus, anything floating |

`--versions-bg` and `--outline` are removed: versions are plain Data text, and
`--muted` covers the old tertiary text. The installed-to-new version box on a
pending update card uses `--chip`, which differs from `--card` and
`--card-hover` in both themes.

### Accent and controls

| Token | Dark | Light | Role |
|---|---|---|---|
| `--accent` | `#c4b5fd` | `#7c3aed` | Primary fill, accent text, focus ring, switch on, progress fill |
| `--on-accent` | `#1b1236` | `#ffffff` | Text and icons on `--accent` |
| `--accent-hover` | `#d4c8fe` | `#6d28d9` | Hovered primary button |
| `--btn-secondary-bg` | `#2c2935` | `#ffffff` | Secondary button |
| `--btn-secondary-text` | `#f1edf6` | `#111827` | |
| `--btn-secondary-border` | `#45404f` | `#d5d1e0` | |
| `--btn-secondary-hover` | `#36323f` | `#f4f3f7` | |
| `--active-bg` | `#2e2748` | `#ede9fe` | Current nav item, pressed filter pill, chosen theme option |
| `--active-text` | `#e4dcff` | `#6d28d9` | |

There is one purple. The old split between `--accent` (`#dfd5ff`) and
`--btn-primary-bg` (`#c4b5fd`) in dark is gone. Nav, filter pills and the theme
picker share the `--active-*` pair, so the pressed pill is tinted lavender in
both themes.

### Semantic colours

Each has a text colour, a tint background and an inset line.

| Token set | Dark text / bg / line | Light text / bg / line | Meaning |
|---|---|---|---|
| `--success-*` | `#7ee2a8` / `#11291e` / `#1e4a34` | `#047857` / `#ecfdf5` / `#a7f3d0` | Installed, install finished |
| `--update-*` | `#8ccfff` / `#0f2638` / `#1d4566` | `#0369a1` / `#eff8ff` / `#bae0fd` | A newer version is waiting; new version number |
| `--btn-update-bg` / `-text` | `#8ccfff` / `#071a2a` | `#0369a1` / `#ffffff` | Update button; update counter in the nav |
| `--warning-*` | `#f5c86a` / `#33280f` / `#5a4613` | `#b45309` / `#fffbeb` / `#fde68a` | Needs attention but nothing failed |
| `--danger-*` | `#ff9c9c` / `#3a1719` / `#5e2427` | `#b91c1c` / `#fef2f2` / `#fecaca` | Errors, failed install |
| `--badge-*` | `#e4dcff` / `#2e2748` / `#453a6e` | `#6d28d9` / `#f5f3ff` / `#ddd6fe` | Product badges ("Beta") |

Rules:

- "Coming soon" is a **neutral** tag (`--text-2` on transparent, inset
  `--border-strong`), not a badge and not yellow. A coming-soon card shows no
  catalog badge: Nova Cirrus's "Soon" would repeat the tag.
- Emphasis that is not a status ("100% open source") uses `--accent`.
- "No launch data" is plain `--muted` text; it is not a warning.
- Update moved from yellow to blue so that it cannot be read as a warning.

### Background art (`--bg-art`)

Drawn in CSS, with nothing to fetch.

- **Dark:** a violet glow (`rgb(43 31 80 / .55)`, top right) over `#100e14`,
  and one tile of dim stars. The glow is quieter than before, but it does not
  separate the cards: `--card` against the glow is 1.01:1. The `--border`
  hairline does (1.37:1).
- **Light:** a 26px dot grid, a faint amber glow bottom right.

Cards, chips and the sidebar are opaque, so the art never shows under text.
`--text`, `--text-2`, `--muted` and `--accent` reach at least 4.5:1 against
every point of the background in both themes. The worst cases are light
`--muted` (4.89:1) and light `--accent` (4.82:1).

## 4. Shape and elevation

| Token | Value | Used for |
|---|---|---|
| `--radius-xs` | 6px | Tags, counters, the keyboard key |
| `--radius-sm` | 8px | Controls: buttons, inputs, nav items, inset boxes |
| `--radius-md` | 12px | Cards, panels, rows, empty states, toast |
| `--radius-lg` | 16px | Feature surfaces only: Home hero, News roadmap feature |
| `--radius-pill` | 999px | Filter pills, nav counter, switch |

The bigger the surface, the bigger the corner. Elevation comes from fill plus
the `--border` hairline in dark, and from the hairline plus `--shadow` in light.
Hover raises the border to `--border-strong` in both themes.

## 5. Layout and spacing

- **Window:** 1280 × 820 by default, at least 900 × 600.
- **Grid:** sidebar 16.5rem, content fills the rest. The page scrolls; the
  sidebar and search bar stay fixed.
- **Search bar:** 3.5rem tall, field up to 32rem wide, 0.75rem from the top.
  No divider line at rest (see Inputs).
- **Page padding:** 1.5rem top, 2rem sides and bottom.
- **Rhythm:** 2rem between page sections; 1.25rem after a page header; 0.75rem
  between a section heading and its content; 0.75rem gap in every card grid.
- **Card padding:** 1.25rem (cards, panels); 2rem for the feature surfaces;
  0.75rem × 1rem for compact rows.
- **Grids:** app cards `auto-fill, minmax(15rem, 1fr)`; update cards 20rem;
  installed rows 18rem.
- **Alignment:** everything is left aligned. Counts and secondary facts sit at
  the right end of their heading row.

### Responsive

| Window width | Sidebar | Home and News | Quick launch |
|---|---|---|---|
| 1100px and up | 16.5rem with labels | Two columns | `minmax(15rem, 1fr)`: 3 per row at 1280px |
| 900 to 1099px | 4.5rem icon rail, labels in tooltips | One column | Same grid: 3 per row at 1000px |

Quick launch uses the app card grid. Six tiles per row would leave about 150px
per tile at 1280px, too narrow for a name, a two-line description and a Launch
button. App card grids keep `minmax(15rem, 1fr)`, which gives at least two
columns at 900px.

### Overflow

| Text | Rule |
|---|---|
| App name | One line. Never wraps. Ends in "…" when longer than its column; the full name is in the tooltip. This replaces the earlier rule that a name is never clipped. |
| Tagline | One line, ends in "…"; the full tagline is in the tooltip. |
| Description | Clamped to two lines. Always reserves two lines so footers line up. |
| Tag, version, count | Never wraps. |
| Release notes, errors | Wrap freely. |

## 6. Components

### Page header

Every page opens with one `h1` (page role) and, where useful, one lead
sentence. Filter pills or tabs sit under it. Nothing above the title.

### Section heading

`h2` (section role), an optional one-line description in Small `--muted`, and
an optional count at the right in Label `--muted` ("4 apps", "1 ready").

### Buttons

One height (32px minimum), one corner (sm), 0.875rem side padding, 16 to 18px
icon before the label. Variant and state are separate: every variant has every
state.

| Variant | Class | Use |
|---|---|---|
| Primary | `.btn-primary` | The one action a surface is for: Launch, Install, Update all, Explore the apps |
| Secondary | `.btn-secondary` | Everything beside it: View changelog, Pause, Star on GitHub, Notify me |
| Update | `.btn-update` | Update one app to its newer version, on its card and on Downloads & updates |
| Ghost | `.btn-ghost` | Low-priority text actions inside a panel ("Show all") |

| State | Look | Notes |
|---|---|---|
| Hover | Fill moves a step toward the text colour | |
| Pressed | Moves down 1px | |
| Focus | 2px `--accent` ring, offset 2px | Keyboard only (`:focus-visible`) |
| Disabled | Opacity 0.45, keeps its variant colours | `disabled` attribute; not focusable |
| Loading | Spinner replaces the icon, label in the -ing form, width kept | `aria-busy="true"`; not clickable |

A button never changes variant on hover. Notify me is secondary wherever it
appears. "Coming soon" is a tag, not a button.

### Tags

Small facts about an app. Label role, xs corner, 0.125rem × 0.5rem padding,
inset 1px line so every tag keeps the same size, never wrapped.

| Kind | Colours | Content |
|---|---|---|
| Status | `--success-*` or `--update-*`, with a 6px dot | Installed, Update |
| Badge | `--badge-*` | Beta |
| Neutral | `--text-2`, transparent, `--border-strong` line | Coming soon |

A card shows at most one status tag and one badge.

### Filter pills

Label role, pill corner, 28px tall, `--border-strong` outline. Pressed uses
`--active-*` with no outline; the state is `aria-pressed`. Category pills and
platform pills are separated by a 1px divider.

### App card (All apps)

```
[icon 40]  Name (Title)              [Badge] [Status]
           Tagline (Small, muted)            version (Data)
Description, two lines (Text, --text-2)
[progress, only while installing]
Platforms (Small, muted)                       [Action]
```

- The right column (tags over version) is centred on the icon and about as
  tall as it, so status and version read as one block beside the logo.
- The footer holds only the platforms and the one action.
- Upcoming apps use the sidebar fill.

| State | Status tag | Version | Action |
|---|---|---|---|
| Installed | Installed (success) | Installed version | Launch (primary) |
| Update waiting | Update (update) | New version in `--update`; old version in the tooltip | Update (update) |
| Available | none | Latest version | Install (primary) |
| Installing | none | Version being installed | Installing… or Updating… (its variant, loading) and the progress block |
| Install failed | none | Latest version | Retry (its variant); the error in the progress block |
| Coming soon | Coming soon (neutral) | none | Notify me (secondary) |

### Quick launch tile (Home)

Icon, version (Data) at the right, name, two-line description and a
full-width primary Launch button. Quick launch is the first section on Home.

### Install progress

A 6px bar on its own line (`--chip` track, `--accent` fill), then the step and
bytes ("Downloading 42% · `8.8 MB / 21.0 MB`"), then the button. With no percent
known, a band sweeps the bar. On Downloads & updates the row adds the time
left, the platform and a speed sparkline.

### Inputs

- **Search:** `--card` fill, sm corner, 36px tall, no border at rest
  (transparent 1px border so focus does not shift layout), `--shadow` in light.
  Icon on the left, the shortcut key (Ctrl K, or ⌘K on macOS) on the right,
  hidden while the field has focus. Focus shows an `--accent` border and a soft
  3px ring. The search bar has **no divider line at rest**; a `--border`
  hairline fades in under it only once the page has scrolled.
- **Switch:** a 32 × 18px track with a thumb, used for auto-update on both
  Settings and Downloads & updates. On uses `--accent`.
- **Theme picker:** three options as one segmented control; the chosen one uses
  `--active-*`.

### Feedback

- **Empty state:** a card in `--text-2` that says what is missing and, where
  possible, offers the next step ("Browse all apps").
- **Errors:** `--danger` text, worded as what failed and why; the text can be
  selected and copied.
- **Toast:** bottom right, `--card` fill, md corner, `--shadow-overlay`, slides
  up 8px over 160ms, hides after 3s. A success toast would have a `--success`
  dot; today every toast reports a failure.

### Footer

Quiet text in `--muted` above a `--border` hairline, not a panel.

## 7. Interaction

- **Focus:** one 2px ring in `--accent`, offset 2px, shown for the keyboard
  only (`:focus-visible`). Focus is kept when a page redraws.
- **Keyboard order:** sidebar, search, filter pills, then each card's action in
  reading order. Cards themselves are not focusable.
- **State changes:** colour, border and shadow ease over 120ms.
- **Page change:** the new page fades in and rises 6px over 160ms. A redraw of
  the same page never animates.
- **Search as a launcher:** Ctrl/⌘ K focuses and selects the search; typing
  filters All apps; Enter launches the first result that can be launched; Esc
  clears the search, and a second Esc leaves the field.
- **Opening page:** Home when at least one app is installed, otherwise All apps.
- **Desktop feel:** UI labels cannot be selected by dragging and images cannot
  be dragged. Release notes, links and errors can still be selected.
- **Reduced motion:** every transition and animation is off when the OS asks.

## 8. Icons

Drawn in `src/ui/icons.js` on a 24px grid in a lucide style: strokes only, 1.6
stroke width, round caps and joins, colour from the surrounding text. Sizes:
20px in the sidebar, 16 to 18px in buttons, 16px in the search field. App icons
are glyphs on a coloured tile, drawn inline without blur filters.

## 9. Copy

- Sentence case everywhere (section 2).
- A button says what happens: Launch, Install, Update, Update all. The status
  that follows uses the same verb: Installing…, Installed, Install failed.
- Errors name what failed and why; they do not apologise.

Strings that change with this revision: All Apps → All apps, Downloads &
Updates → Downloads & updates, News & Changelog → News & changelog, Quick
Launch → Quick launch, What's New → What's new, Pending Updates → Pending
updates, View Changelog → View changelog, Notify Me → Notify me, Coming Soon →
Coming soon, Developer Tools → Developer tools, Everyday Utilities → Everyday
utilities, 2 Releases → 2 releases, NOVA SUITE → Nova Suite. Eyebrows such as
"01 / INSTALLED" are removed.

## 10. How it is enforced

The tests in `src/ui/*.test.js` run on every `npm test`.

Existing:

- every theme sets every variable a component uses, in both themes;
- install, download, Home and News rules use theme variables, not raw colours;
- text colours reach 4.5:1 on every point of both backgrounds;
- cards, chips and the sidebar are opaque;
- card names never wrap;
- icons use the set's stroke and sizes.

Added with this revision (`app-css.test.js`, "review:" tests):

- no raw colour anywhere outside the theme blocks (covers the toast shadow);
- no `text-transform: uppercase` in the stylesheet;
- mono is used only by the Data role;
- contrast, both themes: text on every button variant, tag text on its tag
  background, `--active-text` on `--active-bg`, `--muted` on card, chip and
  sidebar: at least 4.5:1; focus ring and switch track against their surface:
  at least 3:1;
- each family has latin, latin-ext and vietnamese faces, the vietnamese face
  covers U+1EA0-1EF9, every file is bundled and none blocks the first frame;
- an app name and tagline end in "…" (CSS) and carry the full text as their
  title (`view.test.js`); the description always reserves two lines.

Not added, see section 11: axe-core, a rendered font check, keyboard tests.

## 11. Where the build departs from the review draft

Both rollout steps of the draft shipped together. These points were changed
because, measured against the code, the draft did not hold as written.

| Draft | Built | Why |
|---|---|---|
| Light `--muted` `#6b7280` | `#5f6673` | `#6b7280` is 4.09:1 on the background art, 4.38:1 on chips and 4.34:1 on the sidebar, below the document's own 4.5:1 rule. |
| Dark `--border` `#2e2b37`, `--border-strong` `#3d3948` | `#37333f`, `#4a4555` | The hairline is what separates a dark card from the glow (the fills are 1.01:1). `#2e2b37` is 1.22:1 against the card, weaker than the edge it replaces. |
| Pill outline at least 3:1 | Not tested | `--border-strong` is 1.5:1 in both themes. WCAG 1.4.11 does not ask it of a pill: its text identifies it. Focus ring and switch track are tested at 3:1. |
| Quick launch 6 tiles per row | App card grid (3 at 1280px) | Six tiles leave about 150px each. |
| axe-core, rendered Vietnamese text, keyboard tests | Static checks only | The launcher has no npm dependencies and its tests run in plain Node with no browser. Adding them is a separate decision. |
| Relative times as Data | Label | "Released 17h ago" is read as words; splitting it would change how `main.js` rewords it every 30s. |
| Badge and Coming soon on one card | Coming soon only | Nova Cirrus's catalog badge is "Soon". |
| URL example `codingpizza.com` | `github.com/…/releases` | The app's own domain is `coding4pizza.com`, and it appears in prose, not as a value. |

## 12. Decisions on the earlier open questions

1. **Two purples:** merged into one `--accent`.
2. **Pressed filter pill:** uses `--active-*` in both themes.
3. **Installed in dark:** green, via `--success-*`.
4. **"100% open source":** `--accent`.
5. **Notify me:** always secondary. Rank follows the action, not how many
   buttons a page has.
6. **Opening page:** Home when at least one app is installed.
7. **Border in dark:** added (`#2e2b37`), with `--border-strong` on hover.
8. **Toast shadow:** now `--shadow-overlay`, defined per theme.
9. **Capitalisation:** sentence case everywhere.
