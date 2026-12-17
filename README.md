# Helium New Tab

A minimal, unofficial new-tab extension inspired by [Helium's brand kit](https://helium.computer/brand) and [Prism](https://prism.helium.computer/). Plain HTML, CSS, and JavaScript, built with Bun. Shimmer uses Helium Prism's own WebGL renderer.

## Install in Helium

Requires Helium or another Chromium browser, version 117 or later.

Download the ZIP from [Releases](https://github.com/exsesx/helium-new-tab/releases/latest),
extract it, and load the extracted folder through **Load unpacked**. No Bun installation
is needed for a release ZIP.

To build from source:

1. Run `bun install --frozen-lockfile` and `bun run build`.
2. Open `chrome://extensions` in Helium.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the `dist` folder in this project.
5. Open a new tab. If Helium asks, keep the new-tab change.

Disable or remove Helium New Tab on the extensions page to restore your previous new tab. After changing source files, reload the extension there and open a fresh tab.

## Features

- Automatic light and dark appearance, with manual overrides. The dark background follows Helium's own new tab page, or choose Blended to match the toolbar.
- In **Customize → Background**, choose **Theme**, **Shimmer**, **Solid color**, or **Personal photo**. Shimmer
  follows your light or dark appearance. Its bands appear immediately; Prism's WebGL
  renderer adds a slow wave at the display's refresh rate when available, with Prism's
  entrance when you pick Shimmer. With reduced motion, the bands stay still. The choice syncs.
  **Personal photo** shows a picture from this device only. It is kept when you switch to
  another background, and **Remove** deletes it.
  A small preview paints first while the local image decodes. Still JPEG, PNG, WebP, and
  AVIF files keep their original bytes unless their shorter side is longer than the screen's
  longer side; those are scaled down to it and saved as PNG, without compression loss.
  Transparent parts show the page color of the current appearance.
- Optional clock and date, with 12-hour or 24-hour time and optional seconds.
- 37 interface languages, with localized dates and times.
- Custom installed fonts for the interface, clock, date, and search field.
- Search through the browser's default provider or navigate directly to a website.
  Bare names open only with a known top-level domain, so `example.com` opens a site while
  `next.js` searches. Local names such as `localhost:3000`, `printer.local`, and IP
  addresses open over HTTP. Start typing while the page has focus to search, even after
  pressing Escape in the address bar, or press `/` to focus search. Turn off
  **Customize → Search & shortcuts → Type anywhere to search** to leave only `/`.
  Hold Ctrl, Cmd, or Alt while pressing Enter or clicking the arrow, or middle-click the
  arrow, to open the result in a background tab and stay on this page, as links do. Add
  Shift to switch to the new tab, or hold only Shift to open a new window.
- Up to eight pinned sites in a row below the clock and date, added, renamed, reordered, and
  removed in **Customize**. They are off by default; turn on **Customize → Search & shortcuts → Show pinned
  sites** to show the row. Turning it off again keeps the list. Sites are chosen by hand,
  never collected from browsing history. They are ordinary links, so Ctrl, Cmd, or a middle
  click opens a background tab and Shift opens a new window. Each shows a colored letter, or
  its cached favicon when service icons are on. The row is drawn with the first paint and
  takes no space until a site is pinned.
- Keyboard-accessible settings that adapt to small windows and respect reduced motion.
- Preferences and pinned sites saved in the extension's browser profile and synced across
  devices when the browser syncs extension data. Service icons stay a per-device choice.
- No analytics, remote fonts, or external network requests.
  Required permissions are `search` and `storage`, neither of which shows an install warning.
  Service icons ask for the optional `favicon` permission when you turn them on.

The tab keeps Helium's unframed asterisk in the same neutral gray in both themes.
You can change the page appearance separately. Custom browser theme palettes are not detected automatically.

The search field resolves bangs locally using [Helium's bang catalog](https://services.helium.imput.net/bangs.json),
with a bundled snapshot that works offline.
For example, `!yt quiet music`, `quiet !yt music`, and `quiet music !yt` open YouTube directly.
Aliases are case-insensitive. The catalog's format flags control query encoding and whether
a bare bang opens the site's home page or its search URL. Bangs that require a hostname,
such as `!rtfd`, fall back to ordinary search when no valid name is supplied.
The first bang token is used; an unknown bang stays in the query sent to your default provider.
A recognized bang shows the service's name before the query, like Helium's address bar keyword mode.
Website addresses still open directly.

The bundled catalog loads only when the input contains a bang. The extension does not download
or cache catalog updates; new catalogs ship with extension releases. A weekly workflow opens
a pull request with catalog updates; see [release instructions](docs/releasing.md).
Turn on **Customize → Search & shortcuts → Show service icons** to replace the search icon with the destination's
favicon while you type a recognized bang. Icons come from the browser's own favicon cache
through the optional `favicon` permission, which the browser asks you to grant when you turn
the setting on. Nothing is downloaded, and sites you have never visited keep the search icon.
Removing the permission on the extensions page turns the setting off again.
The image has rounded corners and fades in and out. Reduced-motion settings keep fades like
this one and remove movement, so Customize fades in place instead of sliding.
Unknown bangs keep the search icon. Pinned sites use the same cache, and sites without a
cached icon keep their letter. The localhost preview cannot show service icons.
Custom address-bar shortcuts are not included.
The localhost preview supports the same local bangs and uses DuckDuckGo for ordinary searches.

## Development

Use Bun 1.4.5 and Node 26 for development tooling. Run `bun install --frozen-lockfile`, then `bun run dev` and open http://127.0.0.1:4173. Installation also sets up the Husky pre-commit and pre-push hooks automatically. The dev command builds the extension and watches all of `src/` with one serialized rebuild pipeline. Refresh the preview after edits. Restart the dev command after editing build scripts.

```text
src/                       # Everything that ships: edit here
  index.html               # New-tab page shell
  manifest.json            # Extension metadata and permissions
  app.js                   # Search, clock, preferences, language switching
  bootstrap.js             # Synchronous title, appearance, font and page-text startup
  style.css                # New-tab page styles
  assets/                  # Tab icon sources, extension SVG and raster icon sizes
  lib/                     # Preferences, font, search and date/time logic
  settings/                # Drawer markup, styles and handlers loaded on first open
  i18n/                    # Language matching and translation loader
    locales/               # Editable JSON dictionaries
  vendor/prism/            # Helium Prism's Shimmer renderer and shaders (GPL-3.0)
scripts/                   # Bun build and preview/watch server
tests/                     # Unit and build tests
e2e/                       # Playwright tests against the preview
dist/                      # Entirely generated; do not edit
```

`bun run build` deletes and regenerates `dist/`. Its assets directory contains copied images plus compiled JavaScript. It is ignored by Git, linting, and formatting. Only the generated `dist/` directory is needed for installation; rebuild it after a fresh checkout.

The toolbar, extension manager and store use Helium's black asterisk on a silver Graphite tile. The toolbar action stays disabled. The page logo and tab icon are separate assets.

Before the page loads, [Chromium picks a manifest icon for the tab](https://github.com/chromium/chromium/blob/main/chrome/browser/extensions/extension_url_overrides.cc#L609-L626). The manifest and the page both point to `assets/tab-icon-32.png` so the asterisk stays the same on 1× and 2× displays. Keep the 16 px tile in `action.default_icon` only. The tab icon preserves Helium's native alpha mask and uses `#858585` for contrast on both light and dark tabs.

Normal builds use the checked-in PNGs. Regenerate them from the SVGs with [librsvg](https://gitlab.gnome.org/GNOME/librsvg) when the artwork changes.

```sh
rsvg-convert -w 32 -h 32 -o src/assets/tab-icon-32.png src/assets/favicon-neutral.svg

for size in 16 32 48 96 256; do
  rsvg-convert -w "$size" -h "$size" \
    -o "src/assets/extension-icon-$size.png" src/assets/extension-icon.svg
done

# Center 96 px of artwork on the store icon’s transparent 128 px canvas.
rsvg-convert -w 96 -h 96 --page-width 128 --page-height 128 --left=16 --top=16 \
  -o src/assets/extension-icon-128.png src/assets/extension-icon.svg
```

- `bun run build`: validate translation coverage, then compile/copy all sources.
- `bun run dev`: build, serve, and watch all sources.
- `bun run lint` / `bun run lint:fix`: check JavaScript with Oxlint or apply safe fixes.
- `bun run format` / `bun run format:check`: format source with Oxfmt or check it.
- `bun test`: check routing, preferences, date/time, language resolution, translation coverage, loading failures, and language-switch races.
- `bun run check`: lint, formatting, tests, and production build.
- `bun run metrics`: rebuild and package the extension, then measure its default English new tab
  in an unpacked, headless Chromium session. Uses the same Playwright browser setup as `test:e2e`.
  The report shows release ZIP size, unpacked file bytes, and the unique local files requested
  through load, clock initialization, and first contentful paint. Timings start at navigation,
  excluding browser launch; the first tab uses a fresh profile and the next ten reuse it.
  Compare timing runs on the same machine and browser. Pull requests and `main` builds put the
  report in the **Checks** workflow run summary.
- `bun run test:e2e`: drive the preview in Chromium with Playwright: theme painting,
  settings persistence, language switching, keyboard focus, and search destinations.
  Run `bun x playwright install chromium` once first, or point
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE` at an installed Chromium.

### Manual checks in Helium

Run `bun run check`, reload the unpacked `dist/` extension, and open a fresh tab.
The localhost preview uses DuckDuckGo and cannot verify native browser integration.

- Confirm the extension opens as the new-tab page and the address bar keeps initial focus.
- Submit a sample query through the page and confirm it uses the browser's default search
  provider. Check direct navigation with `https://example.com`.
- Check that the tab title loads and the asterisk keeps its shape and tint from startup in both browser themes.
- Change appearance, language, clock, and font preferences; open another new tab and confirm
  they persist without a flash of the default settings.
- Check Ctrl or Cmd+Enter opens searches, bangs, and addresses in a background tab,
  Ctrl or Cmd+Shift+Enter switches to the new tab, and Shift+Enter opens a window.
- Check `/` search focus, typing on the page after pressing Escape in the address bar,
  Escape dismissal, keyboard navigation in Customize, and the settings layout in narrow
  and short windows.

## Languages

**Customize → Language** defaults to **Automatic**, which follows your supported browser
languages and falls back to English. A manual choice updates the interface, tab title,
and date and time formatting, and is saved on this device.

Available languages: Albanian, Bosnian, Bulgarian, Catalan, Croatian, Czech, Danish,
Dutch, English, Estonian, Finnish, French, German, Greek, Hungarian, Icelandic, Irish,
Italian, Japanese, Korean, Latvian, Lithuanian, Macedonian, Maltese, Norwegian Bokmål,
Polish, Portuguese, Romanian, Serbian (Latin), Simplified Chinese, Slovak, Slovenian,
Spanish, Swedish, Traditional Chinese, Turkish, and Ukrainian.

**Russian is intentionally excluded and must not be added.**

Translations have not received native-speaker review. Date and time formatting depends
on the browser's built-in locale support and may fall back to another locale.

## Releases and contributing

Use Conventional Commits. The local pre-commit hook lints and formats staged files, and the
pre-push hook runs lint, formatting, tests, and the build. GitHub Actions repeats these checks on pull requests and `main` pushes.
Version tags create release ZIPs with checksums. Chrome Web Store upload and optional
review submission use a separate manual workflow after account setup.
See [release instructions](docs/releasing.md).

## License and privacy

Original code is [MIT licensed](LICENSE), Copyright 2026 Oleh Vanin. Reused Helium artwork and
the Helium Prism renderer retain GPL-3.0, so the extension as distributed is GPL-3.0-only as a
whole; see [third-party notices](THIRD_PARTY_NOTICES.md).
This is an unofficial project, not affiliated with or endorsed by Helium or imput.

See the [privacy policy](PRIVACY.md). No analytics or backend is used.
