import { beforeAll, expect, test } from "bun:test";
import { build, root } from "../scripts/build.js";

const dist = (path) => Bun.file(`${root}dist/${path}`);

beforeAll(async () => {
  await build();
}, 30_000);

test("uses the same tab icon before and after load in either theme", async () => {
  const { icons } = await dist("manifest.json").json();
  const html = await dist("index.html").text();
  const links = [];

  new HTMLRewriter()
    .on('link[rel~="icon"]', {
      element(link) {
        links.push({ href: link.getAttribute("href"), media: link.getAttribute("media") });
      },
    })
    .transform(html);

  expect(links).toEqual([{ href: icons[32], media: null }]);
});

test("keeps the Graphite tile out of the 1× and 2× new-tab favicon slots", async () => {
  const { icons, action } = await dist("manifest.json").json();

  // Chromium takes the smallest manifest icon at least as large as the requested size.
  const sizes = Object.keys(icons)
    .map(Number)
    .sort((a, b) => a - b);

  for (const size of [16, 32]) {
    const source = sizes.find((candidate) => candidate >= size);

    expect(icons[source]).toBe("assets/tab-icon-32.png");
    expect(action.default_icon[size]).toBe(`assets/extension-icon-${size}.png`);
    expect(await dist(action.default_icon[size]).exists()).toBe(true);
  }

  expect(await dist("assets/tab-icon-32.png").exists()).toBe(true);
  expect(action.default_state).toBe("disabled");

  for (const size of [48, 96, 128, 256]) {
    expect(icons[size]).toBe(`assets/extension-icon-${size}.png`);
    expect(await dist(icons[size]).exists()).toBe(true);
  }

  expect(await dist("assets/extension-icon.svg").exists()).toBe(true);
});

test("writes the package version into the packaged manifest", async () => {
  const { version } = await Bun.file(`${root}package.json`).json();
  const manifest = await dist("manifest.json").json();

  expect(manifest.version).toBe(version);
  expect(manifest.manifest_version).toBe(3);
});

test("packages the compact bang catalog next to the page scripts", async () => {
  const catalog = await dist("data/bangs.json").json();
  const app = await dist("assets/app.js").text();

  expect(catalog.length).toBeGreaterThan(1000);
  expect(catalog.every(({ s }) => typeof s === "string" && s.trim() !== "")).toBe(true);
  expect(catalog.every((entry) => !Object.hasOwn(entry, "sc"))).toBe(true);
  expect(app).toContain("../data/bangs.json");
});

test("ships no remote service URLs in page scripts", async () => {
  const scripts = [...new Bun.Glob("**/*.js").scanSync({ cwd: `${root}dist` })];

  expect(scripts).toContain("bootstrap.js");

  for (const path of scripts) {
    const code = await dist(path).text();

    expect(code).not.toContain("google.com/s2/favicons");
  }
});
