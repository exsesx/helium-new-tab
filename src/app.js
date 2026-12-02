import { createTranslator, languages, resolveLanguage } from "./i18n/index.js";
import { createClock } from "./lib/clock.js";
import {
  backdrops,
  DEFAULT_PAGE_COLOR,
  PINNED_SITES_KEY,
  PREFERENCES_KEY,
  readPinnedSites,
  readPreferences,
} from "./lib/model.js";
import { createSearchForm } from "./lib/search-form.js";
import {
  hasServiceIcons,
  onServiceIconsRevoked,
  requestServiceIcons,
  serviceIconsSupported,
} from "./lib/service-icons.js";
import { showSiteFavicons } from "./lib/site-favicons.js";
import { renderPinnedSites } from "./lib/site-tiles.js";
import { applyWallpaper, WALLPAPER_KEY } from "./lib/wallpaper.js";
import {
  createChangeOrder,
  createSyncWriter,
  deviceId,
  mergeSynced,
  onSyncedChange,
  readSyncedSnapshot,
} from "./lib/sync.js";
import { applyAppearance, loadPinnedSites } from "./lib/preferences.js";

function showStoredWallpaper() {
  const id = document.documentElement.dataset.wallpaper;
  void import("./lib/wallpaper-file.js").then(({ showWallpaperFile }) => showWallpaperFile(id));
}

if (document.documentElement.dataset.wallpaper) {
  showStoredWallpaper();
}

const shimmerMotion = matchMedia(
  "(prefers-reduced-motion: no-preference) and (forced-colors: none)",
);
let shimmer;
let shimmerUnavailable = false;
// Set when someone picks Shimmer in Customize; ordinary new tabs skip the entrance.
let shimmerIntro = false;
const canShowShimmer = () =>
  document.documentElement.dataset.backdrop === backdrops.shimmer &&
  !document.documentElement.dataset.wallpaper &&
  !document.hidden &&
  shimmerMotion.matches;

function requestShimmerIntro() {
  if (shimmer || shimmerUnavailable || !shimmerMotion.matches) {
    return;
  }

  // Hide the static bands so the entrance starts from Prism's plain surface.
  shimmerIntro = true;
  document.documentElement.dataset.shimmerIntro = "";
}

function endShimmerIntro() {
  shimmerIntro = false;
  delete document.documentElement.dataset.shimmerIntro;
}

async function syncShimmer() {
  if (shimmerUnavailable) {
    endShimmerIntro();

    return;
  }

  if (!canShowShimmer()) {
    shimmer?.stop();
    shimmer = undefined;
    endShimmerIntro();

    return;
  }

  if (shimmer) {
    shimmer.updateColor();

    return;
  }

  // Give the static background a paint before asking the GPU to compile anything.
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  if (!canShowShimmer()) {
    endShimmerIntro();

    return;
  }

  if (shimmer) {
    return;
  }

  const renderer = await import("./lib/shimmer.js").catch(() => null);

  if (canShowShimmer() && !shimmer && !shimmerUnavailable) {
    shimmer = renderer?.startShimmer(
      () => {
        shimmer = undefined;
      },
      { intro: shimmerIntro },
    );
    shimmerUnavailable = !shimmer;
  }

  endShimmerIntro();
}

new MutationObserver(syncShimmer).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-backdrop", "data-wallpaper", "data-theme"],
});
shimmerMotion.addEventListener("change", syncShimmer);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncShimmer);
document.addEventListener("visibilitychange", syncShimmer);
void syncShimmer();

const $ = (id) => document.getElementById(id);

// bootstrap.js runs first and has already validated and applied these.
let preferences = window.__heliumTabPreferences;
let pinned = window.__heliumTabSites ?? loadPinnedSites();
delete window.__heliumTabPreferences;
delete window.__heliumTabSites;

const translator = createTranslator();
const clock = createClock({ clock: $("clock"), date: $("date"), container: $("clock-block") });
const searchForm = createSearchForm({
  form: $("search-form"),
  input: $("search"),
  icon: $("search-icon"),
  service: $("search-service"),
  getPreferences: () => preferences,
  onError: () => notify(translator.text("searchError")),
});
const device = deviceId();
// Synced items whose latest write sync rejected, so their changes are only on this device.
const unsyncedItems = new Set();
const syncWriter = createSyncWriter(
  () => preferences,
  PREFERENCES_KEY,
  (synced) => reportSync(PREFERENCES_KEY, synced),
);
const changeOrder = createChangeOrder(device, preferences);
const sitesWriter = createSyncWriter(
  () => pinned,
  PINNED_SITES_KEY,
  (synced) => reportSync(PINNED_SITES_KEY, synced),
);
const sitesOrder = createChangeOrder(device, pinned);
// Changes this tab made, and current copies it received from another tab or device, even
// copies of what it already shows; see readSyncedSnapshot.
let preferenceChanges = 0;
let siteChanges = 0;
let activeLocale;
let toastTimer;

function notify(message) {
  $("status").textContent = message;

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $("status").textContent = "";
  }, 3500);
}

function saveLocal(key = PREFERENCES_KEY, value = preferences) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    notify(translator.text("storageError"));
  }
}

// Typed font names wait for a pause; other changes sync at once so a quick close keeps them.
function save(key) {
  saveLocal();
  syncWriter.write();

  if (!key.endsWith("CustomFont")) {
    syncWriter.flush();
  }
}

// Customize says when a change is saved here but has not synced, and clears it once one does.
function reportSync(key, synced) {
  if (synced) {
    unsyncedItems.delete(key);
  } else {
    unsyncedItems.add(key);
  }

  settings?.showSyncStatus();
}

window.addEventListener("pagehide", syncWriter.flush);
window.addEventListener("pagehide", sitesWriter.flush);

function applyPreferences(updateAppearance = true) {
  if (updateAppearance) {
    applyAppearance(preferences);
  }

  clock.update(preferences, activeLocale);
  void searchForm.updatePreview();
}

let settings;
let settingsLoading = false;
let settingsStyle;

function loadSettingsStyle() {
  settingsStyle ??= new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "settings/panel.css";
    link.onload = resolve;
    link.onerror = () => {
      link.remove();
      settingsStyle = undefined;
      reject(new Error("Could not load Customize styles"));
    };
    document.head.append(link);
  });

  return settingsStyle;
}

$("open-settings").addEventListener("click", async () => {
  if (settingsLoading) {
    return;
  }

  settingsLoading = true;
  $("open-settings").setAttribute("aria-busy", "true");

  try {
    if (!settings) {
      const [{ createSettings }] = await Promise.all([
        import("./settings/panel.js"),
        loadSettingsStyle(),
      ]);

      settings = createSettings({
        getPreferences: () => preferences,
        getPinnedSites: () => pinned.sites,
        hasUnsyncedChanges: () => unsyncedItems.size > 0,
        translator,
        languages,
        onChange(key, value) {
          if (key === "showServiceIcons" && value) {
            return requestServiceIcons().then((granted) => updatePreference(key, granted));
          }

          updatePreference(key, value);
        },
        onPinnedSitesChange: updatePinnedSites,
      });
    }

    settings.open();
  } catch {
    notify(translator.text("settingsError"));
  } finally {
    settingsLoading = false;
    $("open-settings").removeAttribute("aria-busy");
  }
});

function updatePreference(key, value) {
  if (key === "backdrop" && value === backdrops.shimmer) {
    requestShimmerIntro();
  }

  if (key === "backdrop" && value === backdrops.solid && !preferences.pageColor) {
    // Pick the first swatch in this appearance, then sync it like any chosen color.
    const dark = getComputedStyle(document.documentElement).colorScheme === "dark";
    preferences.pageColor = dark ? "#242c48" : DEFAULT_PAGE_COLOR;
  }

  preferences[key] = value;
  changeOrder.stamp(preferences);
  preferenceChanges++;

  if (key === "language") {
    void updateLanguage();
  } else if (key.endsWith("Font")) {
    applyAppearance(preferences);
  } else {
    applyPreferences();
  }

  if (key === "showServiceIcons" || key === "showPinnedSites") {
    renderSites();
  }

  save(key);
}

// Turn icons off when the permission was removed, such as from the extensions page.
function disableServiceIcons() {
  if (preferences.showServiceIcons) {
    updatePreference("showServiceIcons", false);
  }
}

onServiceIconsRevoked(disableServiceIcons);

if (preferences.showServiceIcons) {
  void hasServiceIcons().then((granted) => {
    if (!granted) {
      disableServiceIcons();
    }
  });
}

// Apply preferences changed by another tab or device. Returns whether anything changed.
function applyExternal(value) {
  if (!changeOrder.isCurrent(value)) {
    return false;
  }

  // A current copy is at least as new as a pending startup read, even when it changes nothing.
  preferenceChanges++;

  const next = readPreferences(value);

  if (JSON.stringify(next) === JSON.stringify(preferences)) {
    return false;
  }

  const rowChanged =
    next.showServiceIcons !== preferences.showServiceIcons ||
    next.showPinnedSites !== preferences.showPinnedSites;

  preferences = next;
  void updateLanguage(true);
  settings?.refresh();

  if (rowChanged) {
    renderSites();
  }

  return true;
}

window.addEventListener("storage", (event) => {
  if (event.key === WALLPAPER_KEY || event.key === null) {
    applyWallpaper(event.newValue);
    showStoredWallpaper();
    settings?.refresh();
  }

  if (event.key !== PREFERENCES_KEY && event.key !== null) {
    return;
  }

  try {
    applyExternal(JSON.parse(event.newValue));
  } catch {
    /* Ignore malformed external data. */
  }
});

onSyncedChange((value) => {
  const merged = mergeSynced(value, preferences);

  if (merged && applyExternal(merged)) {
    saveLocal();
  }
});

// Synced preferences win once they exist; otherwise this device seeds them. A snapshot that
// arrives after a change in this tab is older than that change, so the tab's value seeds it.
void readSyncedSnapshot(() => preferenceChanges).then(({ value, stale }) => {
  const merged = mergeSynced(value, preferences);

  if (stale || !merged) {
    syncWriter.write();
    syncWriter.flush();
  } else if (applyExternal(merged)) {
    saveLocal();
  }
});

// Pinned sites. bootstrap.js has already drawn them with letter tiles when they are on. While
// they are off, the list is kept and synced but the row stays empty.
function showsSiteFavicons() {
  return preferences.showServiceIcons && serviceIconsSupported();
}

function renderSites() {
  const row = $("pinned-sites");
  const links = [...row.querySelectorAll("a")];
  const focused = links.indexOf(document.activeElement);

  renderPinnedSites(row, preferences.showPinnedSites ? pinned.sites : []);

  // Keep keyboard focus in the row when another tab or device changes it.
  if (focused !== -1) {
    const next = row.querySelectorAll("a");
    next[Math.min(focused, next.length - 1)]?.focus();
  }

  if (showsSiteFavicons()) {
    void showSiteFavicons(row);
  }
}

if (showsSiteFavicons()) {
  void showSiteFavicons($("pinned-sites"));
}

function updatePinnedSites(sites) {
  pinned = { ...pinned, sites };
  sitesOrder.stamp(pinned);
  siteChanges++;
  renderSites();

  saveLocal(PINNED_SITES_KEY, pinned);
  sitesWriter.write();
  sitesWriter.flush();
}

// Apply pinned sites changed by another tab or device. Returns whether anything changed.
function applyExternalSites(value) {
  if (!sitesOrder.isCurrent(value)) {
    return false;
  }

  // A current copy is at least as new as a pending startup read, even when it changes nothing.
  siteChanges++;

  const next = readPinnedSites(value);

  if (JSON.stringify(next) === JSON.stringify(pinned)) {
    return false;
  }

  pinned = next;
  renderSites();
  settings?.refresh();

  return true;
}

window.addEventListener("storage", (event) => {
  if (event.key !== PINNED_SITES_KEY && event.key !== null) {
    return;
  }

  try {
    applyExternalSites(JSON.parse(event.newValue));
  } catch {
    /* Ignore malformed external data. */
  }
});

onSyncedChange((value) => {
  if (value && typeof value === "object" && applyExternalSites(value)) {
    saveLocal(PINNED_SITES_KEY, pinned);
  }
}, PINNED_SITES_KEY);

// Synced sites win once they exist. Only a list with sites seeds them, so a new device cannot
// replace another device's list with an empty one before sync delivers it. A snapshot that
// arrives after a change in this tab is older than that change, so the tab's list seeds it.
void readSyncedSnapshot(() => siteChanges, PINNED_SITES_KEY).then(({ value, stale }) => {
  const hasSyncedSites = Boolean(value) && typeof value === "object";
  const seedsSync = stale || (!hasSyncedSites && pinned.sites.length > 0);

  if (seedsSync) {
    sitesWriter.write();
    sitesWriter.flush();
  } else if (hasSyncedSites && applyExternalSites(value)) {
    saveLocal(PINNED_SITES_KEY, pinned);
  }
});

void updateLanguage();

async function updateLanguage(updateAppearance = false) {
  const selection = resolveLanguage(preferences.language, navigator.languages);
  activeLocale = selection.locale;

  applyPreferences(updateAppearance);

  const result = await translator.select(selection.language);

  if (result.stale) {
    return;
  }

  document.documentElement.lang = result.failed ? "en" : selection.locale;
  translator.apply(document);

  if (result.failed) {
    notify(translator.text("languageError"));
  }
}

window.addEventListener("languagechange", () => {
  if (preferences.language === "auto") {
    void updateLanguage();
  }
});
