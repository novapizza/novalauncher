// Button and navigation icons (NOV-135), drawn for the launcher on a 24px grid
// in novasuite's style (its lucide icons): strokes only, round caps and joins.
// Stroke width, size and colour come from app.css (.icon), so each icon takes
// its button's text colour in both themes. Inline markup: nothing is fetched,
// and the icon is in the first frame with its button.
const PATHS = {
  play: `<path d="M8 5v14l11-7z"/>`,
  download: `<path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>`,
  rotate: `<path d="M4 12a8 8 0 1 0 2.35-5.65L4 8.7"/><path d="M4 4v4.7h4.7"/>`,
  "download-circle": `<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v8"/><path d="m8.5 12 3.5 3.5 3.5-3.5"/>`,
  pause: `<rect x="6.5" y="5" width="3.5" height="14" rx="1"/><rect x="14" y="5" width="3.5" height="14" rx="1"/>`,
  close: `<path d="M6 6l12 12M18 6 6 18"/>`,
  bell: `<path d="M6 11a6 6 0 0 1 12 0v4.5l1.5 2.5h-15L6 15.5z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>`,
  external: `<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>`,
  star: `<path d="M12 4.2l2.29 5.44 5.89.5-4.47 3.87 1.34 5.75L12 16.7l-5.05 3.06 1.34-5.75-4.47-3.87 5.89-.5z"/>`,
  grid: `<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>`,
  home: `<path d="M4 10.5L12 4l8 6.5V19a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>`,
  news: `<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 9h8M8 12.5h8M8 16h5"/>`,
  sliders: `<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>`,
  list: `<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>`,
  // The sidebar's theme switch (NOV-159): Match system, Light, Dark.
  monitor: `<rect x="3.5" y="4.5" width="17" height="11.5" rx="2"/><path d="M12 16v4M8.5 20h7"/>`,
  sun: `<circle cx="12" cy="12" r="3.5"/><path d="M12 3.5V5M12 19v1.5M3.5 12H5M19 12h1.5M5.99 5.99l1.06 1.06M16.95 16.95l1.06 1.06M5.99 18.01l1.06-1.06M16.95 7.05l1.06-1.06"/>`,
  moon: `<path d="M19.5 14.5A8 8 0 1 1 9.5 4.5a7.5 7.5 0 0 0 10 10z"/>`,
};

export const ICON_NAMES = Object.keys(PATHS);

export function icon(name) {
  if (!Object.hasOwn(PATHS, name)) throw new Error(`unknown icon: ${name}`);
  return `<svg class="icon" data-icon="${name}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
}
