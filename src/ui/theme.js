// Theme choice from Settings. boot.js applies the same rule before first paint.
const THEME_KEY = "novalauncher.theme";
const CHOICES = ["system", "light", "dark"];

export function readThemeChoice(storage) {
  const stored = storage.getItem(THEME_KEY);
  return stored === "light" || stored === "dark" ? stored : "system";
}

export function applyThemeChoice(choice, { storage, root, prefersDark }) {
  if (!CHOICES.includes(choice)) throw new RangeError(`unknown theme choice: ${choice}`);
  if (choice === "system") storage.removeItem(THEME_KEY);
  else storage.setItem(THEME_KEY, choice);
  const resolved = choice === "system" ? (prefersDark ? "dark" : "light") : choice;
  root.dataset.theme = resolved;
  return resolved;
}

// The sidebar's theme buttons (NOV-159): the one for the stored choice is
// pressed, Match system included, so it and Settings always show the same.
export function markThemeChoice(choice, buttons) {
  if (!CHOICES.includes(choice)) throw new RangeError(`unknown theme choice: ${choice}`);
  for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.themeChoice === choice));
}
