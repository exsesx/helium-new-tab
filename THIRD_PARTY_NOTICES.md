# Third-party notices

The original extension code is Copyright (c) 2026 Oleh Vanin, under the MIT license.
Helium artwork and the Helium Prism renderer remain under their upstream GPL-3.0 license,
included in [licenses/GPL-3.0.txt](licenses/GPL-3.0.txt). The MIT license does not relicense
them. Because the built extension includes the Prism renderer, the extension as distributed
is licensed under GPL-3.0-only as a whole; the original code can still be reused separately
under MIT.

## Helium Prism Shimmer renderer

`src/vendor/prism/gradient-shimmer.ts` and `src/vendor/prism/shaders/` come from
[Helium Prism](https://github.com/imputnet/helium-prism) (`@imput/helium-prism`) at revision
[`0d82f6e39f1c25108f33b1cb48e22811f49216d9`](https://github.com/imputnet/helium-prism/tree/0d82f6e39f1c25108f33b1cb48e22811f49216d9/src/lib),
under GPL-3.0-only. On 2 December 2026 we changed the two shader imports from Vite's `?raw`
suffix to Bun's text imports. The shaders are unchanged. `src/lib/shimmer.js` drives the
renderer in place of Prism's Svelte component.

The renderer uses [OGL](https://github.com/oframe/ogl) 1.0.11, released into the public
domain under the Unlicense included in [licenses/OGL-Unlicense.txt](licenses/OGL-Unlicense.txt).

## Bang catalog

`src/data/bangs.json` is a snapshot of [Helium's published bang catalog](https://services.helium.imput.net/bangs.json),
downloaded on 17 December 2026. Its generation timestamp is `2026-12-15T09:04:05.969Z`.
The catalog is Copyright (c) 2024 Kagi Search, 2026 imput, under the MIT license
included in [licenses/bangs-MIT.txt](licenses/bangs-MIT.txt).

The source header identifies [Kagi's bangs](https://github.com/kagisearch/bangs) and
[Helium's extras](https://github.com/imputnet/helium-services/blob/main/svc/bangs/extras.json)
as its inputs. We converted the published JSON with comments and trailing commas to
standard JSON using `Bun.JSON5.parse`, without changing its entries.
The build packages a compact copy with only the service names, aliases, URL templates, and
format flags that the extension reads.

## Top-level domain list

The search field bundles the [`tlds`](https://github.com/stephenmathieson/node-tlds) package's
list of IANA top-level domains to tell website addresses such as `example.com` from file
names such as `next.js`. It is Copyright (c) 2013 Stephen Mathieson and 2020 Richie Bendall,
under the MIT license included in [licenses/tlds-MIT.txt](licenses/tlds-MIT.txt).

## Helium artwork

Copyright 2026 The Helium Authors.

- `src/assets/favicon-light.png` is Helium's native New Tab favicon.
- `src/assets/favicon-neutral.svg` uses that bitmap as a mask for a neutral gray tint.
- `src/assets/tab-icon-32.png` is the rasterized asterisk used by both the manifest and the page.
- `src/assets/extension-icon.svg` places the unchanged Helium brand mark in black on a Graphite tile.
- `src/assets/extension-icon-*.png` are rasterizations of that SVG.
- The inline logo in `src/index.html` uses Helium's brand-kit geometry with `currentColor`.

Upstream references, inspected at revision `030abda45d9b7f719d3dcbbe570cf07fcc229fe2`:

- [Native favicon](https://github.com/imputnet/helium/blob/030abda45d9b7f719d3dcbbe570cf07fcc229fe2/resources/favicons/favicon_ntp_32.png)
- [Upstream license](https://github.com/imputnet/helium/blob/030abda45d9b7f719d3dcbbe570cf07fcc229fe2/LICENSE)
- [Brand kit](https://helium.computer/brand)

Changes made on 21 September 2026: neutral recoloring, SVG mask wrapping and inline embedding.
On 16 December 2026 the extension icon gained a separate silver frame.
On 17 December 2026 the tab icon gained a single neutral tint for both themes.
Editable sources and build instructions are
included in the matching source release at
[exsesx/helium-new-tab](https://github.com/exsesx/helium-new-tab).

Helium names and branding belong to their respective owners. This is an unofficial
project and is not affiliated with or endorsed by Helium or imput. No trademark
permission is granted by this project's license.
