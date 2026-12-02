import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const dist = resolve("dist");
const files = await readdir(dist, { recursive: true, withFileTypes: true });
let unpacked = 0;

for (const file of files.filter((entry) => entry.isFile())) {
  unpacked += (await stat(join(file.parentPath, file.name))).size;
}

const { version } = await Bun.file(join(dist, "manifest.json")).json();
const zip = await stat(`release/helium-new-tab-${version}.zip`);
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  locale: "en-US",
  viewport: { width: 1440, height: 900 },
});

const samples = [];
const resources = new Set();
const remote = new Set();
const browser = context.browser().version();

try {
  // The first tab uses a fresh profile; the next ten share its browser and cache.
  for (let index = 0; index < 11; index++) {
    const page = await context.newPage();
    const requests = new Set();
    page.on("request", (request) => requests.add(request.url()));
    await page.goto("chrome://newtab/");
    await page.locator(".clock-block[data-ready]").waitFor();
    await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length);

    const timing = await page.evaluate(() => ({
      origin: chrome.runtime.getURL(""),
      paint: performance.getEntriesByName("first-contentful-paint")[0].startTime,
      load: performance.getEntriesByType("navigation")[0].loadEventEnd,
    }));
    samples.push(timing);

    for (const url of requests) {
      if (url.startsWith(timing.origin)) {
        resources.add(new URL(url).pathname.slice(1));
      } else if (/^https?:/.test(url)) {
        remote.add(url);
      }
    }

    await page.close();
  }
} finally {
  await context.close();
}

const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`;
const ms = (value) => `${value.toFixed(1)} ms`;
const rows = [];
let startup = 0;

for (const name of [...resources].sort()) {
  const { size } = await stat(join(dist, name));
  startup += size;
  rows.push(`| \`${name}\` | ${kib(size)} |`);
}

if (!resources.has("index.html") || !resources.has("assets/app.js")) {
  throw new Error("Missing extension startup requests; cannot report a reliable size.");
}

console.log(`## New-tab metrics (${version})\n`);
console.log(`Release ZIP: **${kib(zip.size)}**. Unpacked: **${kib(unpacked)}**.\n`);
console.log("| Default startup file | Uncompressed size |\n| --- | ---: |");
console.log(rows.join("\n"));
console.log(`| **Total** | **${kib(startup)}** |\n`);
console.log(`Distinct HTTP(S) URLs requested by the measured pages: ${remote.size}.\n`);
console.log("| From navigation start | First tab | Next 10: median | Next 10: p90 |");
console.log("| --- | ---: | ---: | ---: |");

for (const [label, key] of [
  ["First contentful paint", "paint"],
  ["Load event end", "load"],
]) {
  const sorted = samples
    .slice(1)
    .map((sample) => sample[key])
    .sort((a, b) => a - b);
  const median = (sorted[4] + sorted[5]) / 2;
  console.log(`| ${label} | ${ms(samples[0][key])} | ${ms(median)} | ${ms(sorted[8])} |`);
}

console.log(
  `\nHeadless Chromium ${browser}, ${process.platform}/${process.arch}, en-US, 1440×900.`,
);
