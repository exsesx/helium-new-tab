import {
  backdrops,
  DEFAULT_PAGE_COLOR,
  PINNED_SITES_KEY,
  PREFERENCES_KEY,
  readPinnedSites,
  readPreferences,
  resolvedFonts,
} from "./model.js";
import { useDarkInk } from "./wallpaper.js";

// Validates a locally stored item, falling back to its defaults when it is missing or broken.
function readStored(key, read) {
  try {
    return read(JSON.parse(localStorage.getItem(key)));
  } catch {
    return read(null);
  }
}

export function loadPreferences() {
  return readStored(PREFERENCES_KEY, readPreferences);
}

export function loadPinnedSites() {
  return readStored(PINNED_SITES_KEY, readPinnedSites);
}

export function applyAppearance(preferences) {
  const root = document.documentElement;

  if (preferences.theme === "system") {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = preferences.theme;
  }

  for (const [key, family] of Object.entries(resolvedFonts(preferences))) {
    root.style.setProperty(`--${key}-font`, family);
  }

  root.dataset.background = preferences.background;
  root.dataset.backdrop = preferences.backdrop;

  if (preferences.backdrop === backdrops.solid) {
    const color = preferences.pageColor || DEFAULT_PAGE_COLOR;
    root.style.setProperty("--page-color", color);
    const rgb = color
      .slice(1)
      .match(/../g)
      .map((hex) => Number.parseInt(hex, 16));
    root.dataset.colorInk = useDarkInk(rgb) ? "dark" : "light";
  } else {
    root.style.removeProperty("--page-color");
    delete root.dataset.colorInk;
  }

  root.dataset.showClock = String(preferences.showClock);
  root.dataset.showDate = String(preferences.showDate);
  root.dataset.showPinnedSites = String(preferences.showPinnedSites);
}
