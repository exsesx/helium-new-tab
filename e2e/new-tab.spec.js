import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const PREFERENCES_KEY = "helium-tab";

// Keep navigations local: answer every remote request with an empty page.
test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>remote</title>" }),
  );
});

async function savePreferences(page, preferences) {
  await page.goto("/");
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
    [PREFERENCES_KEY, preferences],
  );
}

// A slow chrome.storage.sync for a page or a whole context. Each read takes its snapshot when it
// starts, like the real API, and answers once the page calls releaseSyncReads(). Writes over the
// per-item quota are rejected, and so is every write while window.failSyncWrites is set. The
// page's onChanged listeners are kept so a test can deliver another device's change.
async function delaySyncReads(target, synced) {
  await target.addInitScript((initial) => {
    const { promise, resolve } = Promise.withResolvers();

    window.syncData = structuredClone(initial);
    window.syncListeners = [];
    window.releaseSyncReads = resolve;
    window.chrome ??= {};
    window.chrome.storage = {
      sync: {
        async get(key) {
          const value = structuredClone(window.syncData[key]);
          await promise;

          return { [key]: value };
        },

        async set(value) {
          for (const [key, item] of Object.entries(value)) {
            const bytes = new TextEncoder().encode(key + JSON.stringify(item)).length;

            if (window.failSyncWrites || bytes > 8192) {
              throw new Error("QUOTA_BYTES_PER_ITEM quota exceeded");
            }
          }

          Object.assign(window.syncData, structuredClone(value));
        },
      },
      onChanged: {
        addListener(listener) {
          window.syncListeners.push(listener);
        },
      },
    };
  }, synced);
}

// Stores a change from another device and reports it the way chrome.storage.onChanged does.
async function sendSyncChange(page, key, value) {
  await page.evaluate(
    ([changedKey, newValue]) => {
      window.syncData[changedKey] = newValue;

      for (const listener of window.syncListeners) {
        listener({ [changedKey]: { newValue } }, "sync");
      }
    },
    [key, value],
  );
}

// Answers the held reads and waits until the page has handled them.
async function releaseSyncReads(page) {
  await page.evaluate(async () => {
    window.releaseSyncReads();
    await new Promise((resolve) => setTimeout(resolve));
  });
}

test("loads without errors or remote requests", async ({ page }) => {
  const errors = [];
  const remote = [];

  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1")) {
      remote.push(request.url());
    }
  });

  await page.goto("/");

  await expect(page.locator("#clock")).not.toBeEmpty();
  await expect(page.locator("#date")).not.toBeEmpty();
  expect(errors).toEqual([]);
  expect(remote).toEqual([]);
});

for (const [name, colorScheme, preferences, background] of [
  ["light device", "light", {}, "rgb(255, 255, 255)"],
  ["dark device", "dark", {}, "rgb(39, 41, 41)"],
  ["forced dark", "light", { theme: "dark" }, "rgb(39, 41, 41)"],
  ["forced light", "dark", { theme: "light" }, "rgb(255, 255, 255)"],
  ["Blended dark", "dark", { background: "blend" }, "rgb(30, 32, 32)"],
]) {
  test(`paints the ${name} background`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await savePreferences(page, preferences);

    await page.reload();

    const color = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(color).toBe(background);
  });
}

test("arrow keys browse backgrounds without opening the photo picker", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  const solid = page.getByRole("radio", { name: "Solid color", exact: true });
  const photo = page.getByRole("radio", { name: "Personal photo" });
  const choosers = [];
  page.on("filechooser", (chooser) => choosers.push(chooser));

  await solid.check();
  await solid.press("ArrowRight");

  await expect(photo).toBeFocused();
  await expect(solid).toBeChecked();
  expect(choosers).toHaveLength(0);

  await page.keyboard.press("ArrowDown");

  const theme = page.locator('input[name="backdrop"][value="theme"]');
  await expect(theme).toBeChecked();
  await expect(theme).toBeFocused();

  await page.keyboard.press("ArrowUp");

  await expect(photo).toBeFocused();
  await expect(theme).toBeChecked();
  expect(choosers).toHaveLength(0);

  await page.keyboard.press("ArrowLeft");

  await expect(solid).toBeChecked();
  await expect(solid).toBeFocused();
  expect(choosers).toHaveLength(0);
});

for (const key of ["Space", "Enter"]) {
  test(`${key} opens the photo picker after arrow navigation`, async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Customize" }).click();
    const solid = page.getByRole("radio", { name: "Solid color", exact: true });
    await solid.check();
    await solid.press("ArrowRight");

    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press(key);
    await (await chooser).setFiles("src/assets/extension-icon-256.png");

    await expect(page.getByRole("radio", { name: "Personal photo" })).toBeChecked();
    await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);
  });
}

test("chooses a local wallpaper, paints it without app.js, and removes it across tabs", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("radio", { name: "Solid color", exact: true }).check();
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(219, 228, 255)");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("radio", { name: "Personal photo" }).click();
  await (await chooser).setFiles("src/assets/extension-icon-256.png");
  await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);
  await expect(page.getByRole("radio", { name: "Personal photo" })).toBeChecked();
  await expect(page.locator("#color-row")).toBeHidden();

  await page.getByRole("radio", { name: "Solid color", exact: true }).check();
  await expect(page.locator("html")).toHaveCSS("background-image", "none");
  await expect(page.locator("#color-row")).toBeVisible();
  await page.getByRole("radio", { name: "Personal photo" }).check();
  await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);

  await page.reload();
  await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);
  const displayedBytes = await page.evaluate(async () => {
    const url = document.documentElement.style.backgroundImage.slice(5, -2);
    const response = await fetch(url);

    return Array.from(new Uint8Array(await response.arrayBuffer()));
  });
  expect(Buffer.from(displayedBytes)).toEqual(await readFile("src/assets/extension-icon-256.png"));
  await page.getByRole("button", { name: "Customize" }).click();

  const second = await context.newPage();
  await second.route("**/assets/app.js", (route) => route.abort());
  await second.goto("/");
  await expect(second.locator("html")).toHaveCSS("background-image", /data:image\/webp;base64,/);

  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.locator("html")).toHaveCSS("background-image", "none");
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(219, 228, 255)");
  await second.unroute("**/assets/app.js");
  await second.reload();
  await expect(second.locator("html")).toHaveCSS("background-image", "none");

  await page.getByRole("radio", { name: "Shimmer", exact: true }).check();
  await page.locator("#wallpaper").setInputFiles("src/assets/extension-icon-256.png");
  await expect(second.locator("html")).toHaveCSS("background-image", /blob:/);
  await expect(second.locator("body")).toHaveCSS("content", "none", { pseudo: "before" });
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(second.locator("html")).toHaveCSS("background-image", "none");
  await expect(second.locator("body")).toHaveCSS("background-image", /linear-gradient/, {
    pseudo: "before",
  });
  await second.emulateMedia({ reducedMotion: "reduce" });
  await expect(second.locator("#shimmer")).toHaveCount(0);
  await expect(second.locator("body")).toHaveCSS("opacity", "1", { pseudo: "before" });
  await expect(second.locator("body")).toHaveCSS("background-image", /linear-gradient/, {
    pseudo: "before",
  });
});

test("a photo larger than the screen is stored at screen size, sharp, and transparent", async ({
  page,
}) => {
  await page.goto("/");
  const screenSide = await page.evaluate(
    () => Math.max(screen.width, screen.height) * devicePixelRatio,
  );
  // A portrait photo whose shorter side is twice the screen's longer side: opaque blue on the
  // left, transparent on the right.
  const largePhoto = await page.evaluate(async (side) => {
    const canvas = new OffscreenCanvas(side * 2, side * 3);
    const context = canvas.getContext("2d");
    context.fillStyle = "#3366cc";
    context.fillRect(0, 0, side, side * 3);
    const blob = await canvas.convertToBlob({ type: "image/png" });

    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, screenSide);

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#wallpaper").setInputFiles({
    name: "large.png",
    mimeType: "image/png",
    buffer: Buffer.from(largePhoto),
  });
  await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);

  const stored = await page.evaluate(async () => {
    const url = document.documentElement.style.backgroundImage.slice(5, -2);
    const bitmap = await createImageBitmap(await (await fetch(url)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
    context.drawImage(bitmap, 0, 0);
    const middle = Math.round(bitmap.height / 2);
    const block = context.getImageData(bitmap.width / 4 - 16, middle - 16, 32, 32).data;
    const opaque = [0, 0, 0, 0];

    for (let i = 0; i < block.length; i++) {
      opaque[i % 4] += block[i] / (block.length / 4);
    }

    return {
      width: bitmap.width,
      height: bitmap.height,
      opaque: opaque.map(Math.round),
      transparent: context.getImageData((bitmap.width * 3) / 4, middle, 1, 1).data[3],
    };
  });

  expect(stored).toMatchObject({ width: screenSide, height: screenSide * 1.5, transparent: 0 });

  // Helium adds anti-fingerprinting noise to canvas reads, which can move even an average by
  // a level or two, so this checks the colors survive rather than exact pixels.
  for (const [channel, expected] of [51, 102, 204, 255].entries()) {
    expect(Math.abs(stored.opaque[channel] - expected)).toBeLessThanOrEqual(2);
  }

  // Half see-through, so black or white text depends on the appearance: keep the theme's.
  await expect(page.locator("html")).not.toHaveAttribute("data-photo-ink");
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(39, 41, 41)");
});

test("an AVIF photo that fits the screen keeps its original bytes", async ({ page }) => {
  // 16×16 #3366cc, lossless, from avifenc.
  const avif = Buffer.from(
    "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAA" +
      "AAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAIgAAAChpaW5mAAAAAAABAAAA" +
      "GmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAEAAAABAAAAAQcGl4aQAA" +
      "AAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEAAgAAgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAKm1kYXQS" +
      "AAoIOAz/2EBAgCQyFBAAAAAUub0fBgMGAnaoXQuqtn1w",
    "base64",
  );

  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#wallpaper").setInputFiles({
    name: "photo.avif",
    mimeType: "image/avif",
    buffer: avif,
  });
  await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);

  const displayedBytes = await page.evaluate(async () => {
    const url = document.documentElement.style.backgroundImage.slice(5, -2);

    return Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer()));
  });
  expect(Buffer.from(displayedBytes)).toEqual(avif);
  await expect(page.locator("html")).toHaveAttribute("data-photo-ink", "light");
});

test("saved Shimmer fades out the static bands when WebGL starts", async ({ page }) => {
  await savePreferences(page, { backdrop: "shimmer" });

  const canRender = await page.evaluate(() =>
    Boolean(
      document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true }),
    ),
  );
  test.skip(!canRender, "Shimmer requires WebGL2 without a major performance caveat");

  await page.addInitScript(() => {
    document.addEventListener("transitionend", ({ target, pseudoElement, propertyName }) => {
      if (target === document.body && pseudoElement === "::before" && propertyName === "opacity") {
        window.shimmerFaded = true;
      }
    });
  });

  await page.reload();

  await expect(page.locator("#shimmer")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.shimmerFaded)).toBe(true);
  await expect(page.locator("body")).toHaveCSS("opacity", "0", { pseudo: "before" });
});

test("Shimmer keeps its static bands if WebGL is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    window.shimmerAttempts = 0;
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      if (type === "webgl2") {
        window.shimmerAttempts++;

        return null;
      }

      return getContext.call(this, type, options);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("radio", { name: "Shimmer" }).check();
  await expect.poll(() => page.evaluate(() => window.shimmerAttempts)).toBe(1);
  await expect(page.locator("html")).not.toHaveAttribute("data-shimmer-intro");
  await expect(page.locator("body")).toHaveCSS("opacity", "1", { pseudo: "before" });
  await expect(page.locator("body")).toHaveCSS("background-image", /linear-gradient/, {
    pseudo: "before",
  });

  await page.getByRole("radio", { name: "Dark", exact: true }).check();
  await expect(page.locator("body")).toHaveCSS("background-image", /linear-gradient/, {
    pseudo: "before",
  });
  await expect(page.locator("#shimmer")).toHaveCount(0);
  expect(await page.evaluate(() => window.shimmerAttempts)).toBe(1);
});

test("the first solid color follows the appearance and the chosen color survives switching modes", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  const swatch = page.getByLabel("Background color");

  await expect(page.locator(".solid-sample")).toHaveCSS("background-color", "rgb(36, 44, 72)");
  await page.getByRole("radio", { name: "Solid color", exact: true }).check();
  await expect(swatch).toHaveValue("#242c48");
  await swatch.fill("#777777");
  await expect(page.locator("#date")).toHaveCSS("color", "rgb(0, 0, 0)");
  await expect(page.locator("#search-form")).toHaveCSS("background-color", "rgb(235, 235, 235)");
  await expect(page.locator("footer")).toHaveCSS("color", "rgb(0, 0, 0)");
  await expect(page.getByRole("dialog")).toHaveCSS("background-color", "rgb(36, 38, 38)");

  await page.getByRole("radio", { name: "Shimmer", exact: true }).check();
  await expect(swatch).toBeHidden();
  await expect(page.getByLabel("Dark background")).toBeHidden();
  await page.getByRole("radio", { name: "Solid color", exact: true }).check();
  await expect(swatch).toHaveValue("#777777");
});

test("Customize requests its stylesheet on demand and waits for it before opening", async ({
  page,
}) => {
  const stylesheet = "**/settings/panel.css";
  const requests = [];
  await page.route(stylesheet, (route) => requests.push(route));
  await page.goto("/");
  expect(requests).toHaveLength(0);

  const customize = page.getByRole("button", { name: "Customize" });
  await customize.click();
  await expect.poll(() => requests.length).toBe(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await requests[0].abort();
  await expect(customize).not.toHaveAttribute("aria-busy");

  await customize.click();
  await expect.poll(() => requests.length).toBe(2);
  await requests[1].continue();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await customize.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(requests).toHaveLength(2);
});

test("settings changes apply at once and persist", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#clock-settings > summary").click();
  await page.getByRole("switch", { name: "Show clock" }).uncheck();

  await expect(page.locator("h1")).toBeHidden();
  await expect(page.getByLabel("Time format")).toBeDisabled();

  await page.keyboard.press("Escape");
  await page.reload();

  await expect(page.locator("h1")).toBeHidden();
  await expect(page.locator("#date")).toBeVisible();
});

test("reduced motion fades Customize in place instead of sliding it", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  const dialog = page.getByRole("dialog");

  await expect(dialog).toHaveCSS("opacity", "1");
  await expect(dialog).toHaveCSS("transform", "none");
});

test("the dark background setting appears only with a dark appearance", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("radio", { name: "Light", exact: true }).check();

  await expect(page.getByLabel("Dark background")).toBeHidden();

  await page.getByRole("radio", { name: "Match device", exact: true }).check();

  await expect(page.getByLabel("Dark background")).toBeVisible();
});

test("Customize closes on a backdrop click but not after a dragged selection", async ({ page }) => {
  await page.goto("/");
  const dialog = page.getByRole("dialog");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#font-settings > summary").click();
  await page.getByLabel("UI", { exact: true }).selectOption("custom");
  const field = page.getByLabel("UI font family");
  await field.fill("JetBrains Mono");

  // Measure the field only after the panel finishes sliding in, with the field in its middle.
  await dialog.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  );
  await field.evaluate((element) => element.scrollIntoView({ block: "center" }));

  const box = await field.boundingBox();
  const backdrop = { x: 100, y: box.y + box.height / 2 };

  // Select the name by dragging from inside the field and releasing over the backdrop.
  await page.mouse.move(box.x + box.width - 10, backdrop.y);
  await page.mouse.down();
  await page.mouse.move(backdrop.x, backdrop.y, { steps: 8 });
  await page.mouse.up();

  // A closing panel stays visible while it fades out, so check that it is still open.
  await expect(dialog).toHaveAttribute("open");

  await page.mouse.click(backdrop.x, backdrop.y);

  await expect(dialog).not.toHaveAttribute("open");
});

test("changes from another tab apply while Customize is open and are not reverted", async ({
  context,
}) => {
  const first = await context.newPage();
  const second = await context.newPage();
  await first.goto("/");
  await second.goto("/");

  await first.getByRole("button", { name: "Customize" }).click();
  await first.locator("#clock-settings > summary").click();
  await second.getByRole("button", { name: "Customize" }).click();
  await second.getByRole("radio", { name: "Dark", exact: true }).check();
  await second.keyboard.press("Escape");

  // The open panel shows the other tab's change instead of keeping a stale copy.
  await expect(first.getByRole("radio", { name: "Dark", exact: true })).toBeChecked();

  await first.getByRole("switch", { name: "Display seconds" }).check();

  // The second tab picks up that later change and keeps its own appearance.
  await expect(second.locator("#clock")).toHaveText(/\d:\d\d:\d\d/);
  await expect(second.locator("html")).toHaveAttribute("data-theme", "dark");

  const saved = await second.evaluate(() => JSON.parse(localStorage.getItem("helium-tab")));

  expect(saved).toMatchObject({ theme: "dark", showSeconds: true });
});

const OLDER_SYNCED_PREFERENCES = {
  [PREFERENCES_KEY]: { theme: "dark", changedAt: 1, changedBy: "another-device" },
};

test("a late startup sync read does not revert a change made meanwhile", async ({ page }) => {
  await delaySyncReads(page, OLDER_SYNCED_PREFERENCES);
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("radio", { name: "Light", exact: true }).check();
  await releaseSyncReads(page);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByRole("radio", { name: "Light", exact: true })).toBeChecked();

  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    PREFERENCES_KEY,
  );
  const synced = await page.evaluate((key) => window.syncData[key], PREFERENCES_KEY);

  expect(saved.theme).toBe("light");
  expect(synced.theme).toBe("light");
});

test("a late startup sync read does not revert another tab's newer change", async ({ context }) => {
  await delaySyncReads(context, OLDER_SYNCED_PREFERENCES);
  const first = await context.newPage();
  const second = await context.newPage();
  await first.goto("/");
  await second.goto("/");

  await second.getByRole("button", { name: "Customize" }).click();
  await second.getByRole("radio", { name: "Light", exact: true }).check();

  await expect(first.locator("html")).toHaveAttribute("data-theme", "light");

  await releaseSyncReads(first);

  await expect(first.locator("html")).toHaveAttribute("data-theme", "light");

  const saved = await first.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    PREFERENCES_KEY,
  );
  const synced = await first.evaluate((key) => window.syncData[key], PREFERENCES_KEY);

  expect(saved.theme).toBe("light");
  expect(synced.theme).toBe("light");
});

test("a late startup sync read does not revert another device's newer change", async ({ page }) => {
  await delaySyncReads(page, OLDER_SYNCED_PREFERENCES);
  await page.goto("/");

  await sendSyncChange(page, PREFERENCES_KEY, {
    theme: "light",
    changedAt: 2,
    changedBy: "another-device",
  });

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await releaseSyncReads(page);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    PREFERENCES_KEY,
  );
  const synced = await page.evaluate((key) => window.syncData[key], PREFERENCES_KEY);

  expect(saved.theme).toBe("light");
  expect(synced.theme).toBe("light");
});

test("a late startup sync read loses to a sync event that confirms the current value", async ({
  page,
}) => {
  const current = { theme: "light", changedAt: 2, changedBy: "another-device" };

  await delaySyncReads(page, OLDER_SYNCED_PREFERENCES);
  await savePreferences(page, current);
  await page.reload();

  // Sync now holds what this tab already shows, which is newer than the pending snapshot.
  await sendSyncChange(page, PREFERENCES_KEY, current);
  await releaseSyncReads(page);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    PREFERENCES_KEY,
  );
  const synced = await page.evaluate((key) => window.syncData[key], PREFERENCES_KEY);

  expect(saved.theme).toBe("light");
  expect(synced.theme).toBe("light");
});

test("switches the interface language", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByLabel("Language").selectOption("de");

  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.locator("#search")).toHaveAttribute("placeholder", /[Ss]uche/);
});

test("a saved language is on the page from its first paint", async ({ page }) => {
  // Record the text each frame is about to paint, from the first frame the page has any.
  await page.addInitScript(() => {
    window.paintedText = [];

    function record() {
      const hint = document.querySelector(".keyboard-hint [data-i18n]");
      const search = document.getElementById("search");

      if (hint && search) {
        window.paintedText.push(`${hint.textContent} | ${search.placeholder}`);
      }

      if (window.paintedText.length < 5) {
        requestAnimationFrame(record);
      }
    }

    requestAnimationFrame(record);
  });

  await savePreferences(page, { language: "de" });
  await page.reload();
  await page.waitForFunction(() => window.paintedText.length >= 5);

  const frames = await page.evaluate(() => window.paintedText);

  expect(new Set(frames)).toEqual(new Set(["zum Suchen | Suchen oder URL eingeben"]));
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
});

test("slash focuses search and Escape leaves it", async ({ page }) => {
  await page.goto("/");

  await page.locator("body").press("/");
  await expect(page.locator("#search")).toBeFocused();

  await page.locator("#search").press("Escape");
  await expect(page.locator("#search")).not.toBeFocused();
});

test("slash focuses search without typing itself", async ({ page }) => {
  await page.goto("/");

  await page.keyboard.press("/");
  await page.keyboard.type("abc");

  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#search")).toHaveValue("abc");
});

test("typing on the page types into search", async ({ page }) => {
  await page.goto("/");

  await page.keyboard.type("abc");

  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#search")).toHaveValue("abc");
  await expect(page.locator("#search-service")).toBeHidden();

  // After Escape, more typing continues the query instead of replacing it.
  await page.keyboard.press("Escape");
  await page.keyboard.type("d");

  await expect(page.locator("#search")).toHaveValue("abcd");
});

test("suggestions and search share one local catalog from the first bang", async ({ page }) => {
  const requests = [];
  const catalogs = () => requests.filter((url) => url.pathname === "/data/bangs.json");
  page.on("request", (request) => requests.push(new URL(request.url())));

  await page.goto("/");
  await page.keyboard.type("music ");

  expect(catalogs()).toHaveLength(0);

  await page.keyboard.type("!");

  await expect(page.getByRole("listbox")).toBeVisible();

  await page.keyboard.type("yt");

  await expect(page.locator("#search-service")).toHaveText("YouTube");
  expect(catalogs()).toHaveLength(1);
  expect(requests.every((url) => url.origin === new URL(page.url()).origin)).toBe(true);
});

test("typing while a button has focus types into search", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).focus();
  await page.keyboard.type("abc");

  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#search")).toHaveValue("abc");
});

test("typing while a link has focus types into search", async ({ page }) => {
  await page.goto("/");

  // No link ships on the page yet, so add one the way pinned sites will.
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "https://example.com/";
    link.textContent = "Example";
    document.querySelector("main").append(link);
  });

  await page.getByRole("link", { name: "Example" }).focus();
  await page.keyboard.type("abc");

  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#search")).toHaveValue("abc");
  await expect(page).toHaveURL("/");
});

test("a space keeps pressing a focused button", async ({ page }) => {
  await page.goto("/");

  await page.keyboard.type("abc");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Customize" }).focus();
  await page.keyboard.press("Space");

  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator("#search")).toHaveValue("abc");
});

test("typing with Ctrl held does not reach search", async ({ page }) => {
  await page.goto("/");

  await page.keyboard.press("Control+b");

  await expect(page.locator("#search")).not.toBeFocused();
  await expect(page.locator("#search")).toHaveValue("");
});

test("typing in Customize stays in Customize", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.type("abc");

  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator("#search")).toHaveValue("");
});

test("with typing to search off, only slash focuses search", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  await page.getByRole("switch", { name: "Type anywhere to search" }).uncheck();
  await page.keyboard.press("Escape");
  await page.reload();

  await page.keyboard.type("abc");

  await expect(page.locator("#search")).not.toBeFocused();
  await expect(page.locator("#search")).toHaveValue("");

  await page.keyboard.press("/");

  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#search")).toHaveValue("");
});

test("names the recognized bang service before the query", async ({ page }) => {
  await page.goto("/");
  const search = page.locator("#search");
  const service = page.locator("#search-service");

  await search.fill("!yt quiet music");

  await expect(service).toBeVisible();
  await expect(service).toHaveText("YouTube");
  await expect(search).toHaveAccessibleDescription("YouTube");

  await search.fill("quiet music");

  await expect(service).toBeHidden();
  await expect(search).toHaveAccessibleDescription("");
});

test("turning off suggestions syncs and keeps bang previews and submission", async ({ page }) => {
  await delaySyncReads(page, {});
  await page.goto("/");
  await releaseSyncReads(page);
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  const limit = page.getByLabel("Bang suggestions");

  await expect(limit).toHaveValue("5");

  await limit.selectOption({ label: "Off" });

  expect(
    await page.evaluate((key) => window.syncData[key].bangSuggestionLimit, PREFERENCES_KEY),
  ).toBe(0);

  await page.reload();
  const search = page.getByRole("textbox", { name: "Search or type a URL" });
  await search.fill("music !yt");

  await expect(search).toHaveAccessibleDescription("YouTube");
  await expect(page.getByRole("listbox")).toBeHidden();

  const request = page.waitForRequest((request) => request.isNavigationRequest());
  await search.press("Enter");

  expect((await request).url()).toBe("https://www.youtube.com/results?search_query=music");
});

test("synced limits update or dismiss suggestions during an edit", async ({ page }) => {
  await delaySyncReads(page, {});
  await page.goto("/");
  await releaseSyncReads(page);
  const search = page.locator("#search");
  const options = page.getByRole("option");

  await search.fill("!yo");

  await expect(options).toHaveCount(5);

  await sendSyncChange(page, PREFERENCES_KEY, { bangSuggestionLimit: 8 });

  await expect(options).toHaveCount(8);

  await search.press("ArrowDown");
  await sendSyncChange(page, PREFERENCES_KEY, { bangSuggestionLimit: 0 });

  await expect(search).toHaveRole("textbox");
  await expect(search).not.toHaveAttribute("aria-activedescendant");
  await expect(options).toHaveCount(0);

  await sendSyncChange(page, PREFERENCES_KEY, { bangSuggestionLimit: 3 });

  await expect(options).toHaveCount(3);
  await expect(search).toHaveValue("!yo");
});

test("suggestions use only cached icons when service icons are enabled", async ({ page }) => {
  const origins = [];
  await page.addInitScript(() => {
    window.chrome ??= {};
    window.chrome.runtime = { getURL: (path) => new URL(path, location.origin).href };
    window.chrome.permissions = { request: async () => true, contains: async () => true };
  });

  await page.route("**/_favicon/**", (route) => {
    const origin = new URL(route.request().url()).searchParams.get("pageUrl");
    origins.push(origin);

    if (origin === "https://www.youtube.com") {
      return route.fulfill({ path: "src/assets/tab-icon-32.png" });
    }

    return route.fulfill({ body: "generic" });
  });

  await page.goto("/");
  const search = page.getByRole("combobox");

  await search.fill("private query !yo");

  await expect(page.getByRole("listbox")).toBeVisible();
  expect(origins).toEqual([]);

  await savePreferences(page, { showServiceIcons: true });
  await page.reload();
  await search.fill("private query !yo");

  const youtube = page.getByRole("option", { name: "!you YouTube", exact: true });
  await expect(youtube.locator("img")).toBeVisible();
  await expect(page.locator("#bang-suggestions img")).toHaveCount(1);
  expect(origins.every((origin) => new URL(origin).origin === origin)).toBe(true);
});

test("Enter completes the active suggestion without submitting", async ({ page }) => {
  await page.goto("/");
  const search = page.getByRole("combobox");

  await search.fill("music !YO");

  await expect(search).toHaveAttribute("aria-expanded", "true");

  await search.press("ArrowDown");
  await search.press("ArrowDown");

  const selected = page.getByRole("option", { selected: true });
  await expect(selected).toHaveAccessibleName("!you YouTube");
  await expect(search).toHaveAttribute("aria-activedescendant", await selected.getAttribute("id"));
  await expect(search).toHaveValue("music !YO");

  await search.press("Enter");

  await expect(search).toHaveValue("music !you");
  await expect(search).toHaveAccessibleDescription("YouTube");
  await expect(search).toBeFocused();
  await expect(search).toHaveAttribute("aria-expanded", "false");
});

test("Tab completes the first alias and Escape dismisses before blurring", async ({ page }) => {
  await page.goto("/");
  const search = page.getByRole("combobox");
  const list = page.getByRole("listbox");

  await search.fill("!youtub");
  await list.waitFor();
  await search.press("Tab");

  await expect(search).toHaveValue("!youtube");
  await expect(list).toBeHidden();

  await search.press("Backspace");
  await list.waitFor();
  await search.press("ArrowDown");
  await search.press("Escape");

  await expect(search).toBeFocused();
  await expect(search).not.toHaveAttribute("aria-activedescendant");
  await expect(list).toBeHidden();

  await search.press("Escape");

  await expect(search).not.toBeFocused();
});

test("clicking a suggestion is undoable and replaces only the edited bang", async ({ page }) => {
  await page.goto("/");
  const search = page.getByRole("combobox");
  const caret = "!gh  quiet !yo".length;

  await search.fill("!gh  quiet !yoxx   music");
  await search.evaluate((input, offset) => input.setSelectionRange(offset, offset), caret);
  await page.getByRole("option", { name: "!you YouTube", exact: true }).click();

  await expect(search).toHaveValue("!gh  quiet !you   music");
  await expect(search).toBeFocused();
  expect(await search.evaluate((input) => input.selectionStart)).toBe(caret + 1);

  await search.press("ControlOrMeta+z");

  await expect(search).toHaveValue("!gh  quiet !yoxx   music");

  await search.press("ControlOrMeta+Shift+z");

  await expect(search).toHaveValue("!gh  quiet !you   music");
});

test("narrow layouts show distinct aliases and scroll back to the best match", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 360 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/");
  const search = page.getByRole("combobox");
  const options = page.getByRole("option");
  const aliases = options.locator("span:first-of-type");

  await search.fill("!britannicaschool");

  await expect(aliases).toHaveCount(3);
  expect(
    await aliases.evaluateAll((items) =>
      items.every((item) => item.scrollWidth <= item.clientWidth),
    ),
  ).toBe(true);

  await search.press("ArrowUp");

  await expect(options.last()).toBeInViewport({ ratio: 1 });

  await search.press("Backspace");

  await expect(options.first()).toBeInViewport({ ratio: 1 });
  await expect(search).not.toHaveAttribute("aria-activedescendant");
});

test("Enter with suggestions open and no selection submits the original query", async ({
  page,
}) => {
  await page.goto("/");
  const search = page.getByRole("combobox");
  await search.fill("quiet music !youtub");
  await expect(page.getByRole("listbox")).toBeVisible();

  const request = page.waitForRequest((request) => request.isNavigationRequest());
  await search.press("Enter");

  expect((await request).url()).toBe("https://duckduckgo.com/?q=quiet%20music%20!youtub");
});

for (const [input, destination] of [
  ["example.com", "https://example.com/"],
  ["localhost:9", "http://localhost:9/"],
  ["!yt quiet music", "https://www.youtube.com/results?search_query=quiet+music"],
  ["next.js", "https://duckduckgo.com/?q=next.js"],
]) {
  test(`submitting "${input}" opens ${destination}`, async ({ page }) => {
    await page.goto("/");

    await page.locator("#search").fill(input);
    const request = page.waitForRequest((request) => request.isNavigationRequest());
    await page.locator("#search").press("Enter");

    expect((await request).url()).toBe(destination);
  });
}

// Pages opened in new tabs or windows need the stub at the context level.
async function routeRemote(context) {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>remote</title>" }),
  );
}

for (const [modifier, name] of [
  ["Control", "a new tab"],
  ["Meta", "a new tab"],
  ["Shift", "a new window"],
]) {
  test(`${modifier}+Enter opens the destination in ${name}`, async ({ page, context }) => {
    await routeRemote(context);
    await page.goto("/");

    await page.locator("#search").fill("quiet music !yt");
    await expect(page.getByRole("listbox")).toBeVisible();

    const opened = context.waitForEvent("page");
    await page.locator("#search").press(`${modifier}+Enter`);

    const newPage = await opened;
    await newPage.waitForURL(/youtube/);

    expect(newPage.url()).toBe("https://www.youtube.com/results?search_query=quiet+music");
    await expect(page).toHaveURL("/");
  });
}

test("a modified click on the submit button opens a new tab", async ({ page, context }) => {
  await routeRemote(context);
  await page.goto("/");

  await page.locator("#search").fill("example.com");
  const opened = context.waitForEvent("page");
  await page.locator(".search-submit").click({ modifiers: ["ControlOrMeta"] });

  const newPage = await opened;
  await newPage.waitForURL("https://example.com/");

  await expect(page).toHaveURL("/");
});

test("a middle click on the submit button opens a new tab", async ({ page, context }) => {
  await routeRemote(context);
  await page.goto("/");

  await page.locator("#search").fill("example.com");
  const opened = context.waitForEvent("page");
  await page.locator(".search-submit").click({ button: "middle" });

  const newPage = await opened;
  await newPage.waitForURL("https://example.com/");

  await expect(page).toHaveURL("/");
});

const SITES_KEY = "helium-tab-sites";

// Pinned sites are off by default, so seeding turns them on unless told otherwise.
async function savePinnedSites(page, sites, preferences = { showPinnedSites: true }) {
  await savePreferences(page, preferences);
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, JSON.stringify({ sites: value })),
    [SITES_KEY, sites],
  );
}

function pinnedLinks(page) {
  return page.getByRole("navigation", { name: "Pinned sites" }).getByRole("link");
}

test("shows no pinned sites row until a site is pinned", async ({ page }) => {
  await savePinnedSites(page, []);
  await page.reload();

  await expect(page.locator("#pinned-sites")).toBeHidden();
  await expect(page.locator("#pinned-sites a")).toHaveCount(0);
});

test("pinned sites are off by default and keep their list while off", async ({ page }) => {
  // Note what bootstrap.js handed over before app.js takes it.
  await page.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      window.bootstrapSites ??= typeof window.__heliumTabSites;
    });
  });

  await savePinnedSites(page, [{ url: "https://github.com/", title: "github.com" }], {});
  await page.reload();

  await expect(page.locator("html")).toHaveAttribute("data-show-pinned-sites", "false");
  await expect(page.locator("#pinned-sites")).toBeHidden();
  await expect(page.locator("#pinned-sites a")).toHaveCount(0);
  expect(await page.evaluate(() => window.bootstrapSites)).toBe("undefined");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  const toggle = page.getByRole("switch", { name: "Show pinned sites" });

  await expect(toggle).not.toBeChecked();
  await expect(page.getByLabel("Name for github.com")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Remove github.com" })).toBeDisabled();
  await expect(page.getByLabel("Site address")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add site" })).toBeDisabled();

  await toggle.check();

  await expect(pinnedLinks(page)).toHaveText(["Ggithub.com"]);
  await expect(page.getByLabel("Site address")).toBeEnabled();
  await expect(page.getByRole("button", { name: "Remove github.com" })).toBeEnabled();

  await toggle.uncheck();

  await expect(page.locator("#pinned-sites")).toBeHidden();

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);

  expect(saved.sites).toEqual([{ url: "https://github.com/", title: "github.com" }]);
});

test("pinned sites are on the page from its first paint without shifting it", async ({ page }) => {
  // Record the tiles and where the search field and row sit in each frame about to paint,
  // from the first frame that has the page.
  await page.addInitScript(() => {
    window.paintedSites = [];

    function record() {
      if (document.getElementById("search")) {
        const links = [...document.querySelectorAll("#pinned-sites a")];
        const searchTop = document.getElementById("search-form").getBoundingClientRect().top;
        const rowTop = document.getElementById("pinned-sites").getBoundingClientRect().top;

        window.paintedSites.push(
          `${links.map((link) => link.textContent).join(" | ")} @ ${searchTop}, ${rowTop}`,
        );
      }

      if (window.paintedSites.length < 5) {
        requestAnimationFrame(record);
      }
    }

    requestAnimationFrame(record);
  });

  await savePinnedSites(page, [
    { url: "https://github.com/", title: "github.com" },
    { url: "https://example.com/", title: "Example" },
  ]);
  await page.reload();
  await page.waitForFunction(() => window.paintedSites.length >= 5);

  const frames = await page.evaluate(() => window.paintedSites);

  expect(new Set(frames).size).toBe(1);
  expect(frames[0]).toMatch(/^Ggithub\.com \| EExample @ /);
  await expect(pinnedLinks(page).first()).toHaveAccessibleName("github.com");
  await expect(pinnedLinks(page).first()).toHaveAttribute("href", "https://github.com/");

  // The visible label names the tile, so no tooltip repeats it.
  await expect(pinnedLinks(page).first()).not.toHaveAttribute("title");
});

test("pinned sites sit below the clock and date, last on the page", async ({ page }) => {
  await savePinnedSites(page, [{ url: "https://github.com/", title: "github.com" }]);
  await page.reload();

  const search = await page.locator("#search-form").boundingBox();
  const date = await page.locator("#date").boundingBox();
  const row = await page.locator("#pinned-sites").boundingBox();

  expect(date.y).toBeGreaterThan(search.y + search.height);
  expect(row.y).toBeGreaterThan(date.y + date.height);
});

test("adds, renames, reorders, and removes pinned sites in Customize", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  await page.getByRole("switch", { name: "Show pinned sites" }).check();
  const address = page.getByLabel("Site address");
  const add = page.getByRole("button", { name: "Add site" });

  await address.fill("github.com");
  await add.click();

  await expect(pinnedLinks(page)).toHaveText(["Ggithub.com"]);
  await expect(pinnedLinks(page).first()).toHaveAttribute("href", "https://github.com/");
  await expect(address).toHaveValue("");
  await expect(address).toBeFocused();

  // Text the search field would search for, and duplicates, are refused where they were typed.
  await address.fill("next.js");
  await address.press("Enter");

  await expect(page.getByText("Enter a website address, such as example.com.")).toBeVisible();
  await expect(address).toHaveAttribute("aria-invalid", "true");

  await address.fill("https://github.com");
  await address.press("Enter");

  await expect(page.getByText("This site is already pinned.")).toBeVisible();

  await address.fill("example.com");
  await page.getByLabel("Name (optional)").fill("Example");
  await add.click();

  await expect(pinnedLinks(page)).toHaveText(["Ggithub.com", "EExample"]);

  // Only moves that stay within the list are offered.
  await expect(page.getByRole("button", { name: "Move github.com up" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Move github.com down" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Move Example up" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Move Example down" })).toBeDisabled();

  const name = page.getByLabel("Name for github.com");
  await name.fill("GitHub");
  await name.press("Enter");

  await expect(pinnedLinks(page).first()).toHaveAccessibleName("GitHub");
  await expect(name).toBeFocused();

  // At the top, the up button is disabled, so focus stays on the row's other move button.
  await page.getByRole("button", { name: "Move Example up" }).click();

  await expect(pinnedLinks(page)).toHaveText(["EExample", "GGitHub"]);
  await expect(page.getByRole("button", { name: "Move Example down" })).toBeFocused();

  await page.keyboard.press("Enter");

  await expect(pinnedLinks(page)).toHaveText(["GGitHub", "EExample"]);
  await expect(page.getByRole("button", { name: "Move Example up" })).toBeFocused();

  await page.getByRole("button", { name: "Remove GitHub" }).click();

  await expect(pinnedLinks(page)).toHaveText(["EExample"]);
  await expect(page.getByRole("button", { name: "Remove Example" })).toBeFocused();

  await page.keyboard.press("Enter");

  await expect(page.locator("#pinned-sites")).toBeHidden();
  await expect(address).toBeFocused();

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);

  expect(saved.sites).toEqual([]);
});

test("pinned sites persist and follow changes from another tab", async ({ context }) => {
  const first = await context.newPage();
  const second = await context.newPage();
  await first.goto("/");
  await second.goto("/");

  // The switch reaches the other tab too, as other preferences do.
  await first.getByRole("button", { name: "Customize" }).click();
  await first.locator("#search-settings > summary").click();
  await first.getByRole("switch", { name: "Show pinned sites" }).check();
  await first.getByLabel("Site address").fill("example.com");
  await first.getByLabel("Site address").press("Enter");

  await expect(pinnedLinks(second)).toHaveText(["Eexample.com"]);

  await second.reload();

  await expect(pinnedLinks(second)).toHaveText(["Eexample.com"]);
});

const OLDER_SYNCED_SITES = {
  [SITES_KEY]: {
    sites: [{ url: "https://github.com/", title: "github.com" }],
    changedAt: 1,
    changedBy: "another-device",
  },
};

test("a late startup sync read does not revert sites pinned meanwhile", async ({ page }) => {
  await delaySyncReads(page, OLDER_SYNCED_SITES);
  await savePinnedSites(page, []);
  await page.reload();

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  await page.getByLabel("Site address").fill("example.com");
  await page.getByLabel("Site address").press("Enter");
  await releaseSyncReads(page);

  await expect(pinnedLinks(page)).toHaveText(["Eexample.com"]);
  await expect(page.getByLabel("Name for example.com")).toHaveValue("example.com");

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);
  const synced = await page.evaluate((key) => window.syncData[key], SITES_KEY);

  expect(saved.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
  expect(synced.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
});

test("a late startup sync read does not revert sites another tab pinned", async ({ context }) => {
  await delaySyncReads(context, OLDER_SYNCED_SITES);
  const first = await context.newPage();
  const second = await context.newPage();
  await savePinnedSites(first, []);
  await first.reload();
  await second.goto("/");

  await second.getByRole("button", { name: "Customize" }).click();
  await second.locator("#search-settings > summary").click();
  await second.getByLabel("Site address").fill("example.com");
  await second.getByLabel("Site address").press("Enter");

  await expect(pinnedLinks(first)).toHaveText(["Eexample.com"]);

  await releaseSyncReads(first);

  await expect(pinnedLinks(first)).toHaveText(["Eexample.com"]);

  const saved = await first.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);
  const synced = await first.evaluate((key) => window.syncData[key], SITES_KEY);

  expect(saved.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
  expect(synced.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
});

test("a late startup sync read does not revert sites another device pinned", async ({ page }) => {
  await delaySyncReads(page, OLDER_SYNCED_SITES);
  await savePinnedSites(page, []);
  await page.reload();

  await sendSyncChange(page, SITES_KEY, {
    sites: [{ url: "https://example.com/", title: "example.com" }],
    changedAt: 2,
    changedBy: "another-device",
  });

  await expect(pinnedLinks(page)).toHaveText(["Eexample.com"]);

  await releaseSyncReads(page);

  await expect(pinnedLinks(page)).toHaveText(["Eexample.com"]);

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);
  const synced = await page.evaluate((key) => window.syncData[key], SITES_KEY);

  expect(saved.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
  expect(synced.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
});

test("a late startup sync read loses to a sync event that confirms the current sites", async ({
  page,
}) => {
  const current = {
    sites: [{ url: "https://example.com/", title: "example.com" }],
    changedAt: 2,
    changedBy: "another-device",
  };

  await delaySyncReads(page, OLDER_SYNCED_SITES);
  await savePinnedSites(page, []);
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
    [SITES_KEY, current],
  );
  await page.reload();

  // Sync now holds what this tab already shows, which is newer than the pending snapshot.
  await sendSyncChange(page, SITES_KEY, current);
  await releaseSyncReads(page);

  await expect(pinnedLinks(page)).toHaveText(["Eexample.com"]);

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);
  const synced = await page.evaluate((key) => window.syncData[key], SITES_KEY);

  expect(saved.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
  expect(synced.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
});

test("adding stops at eight pinned sites", async ({ page }) => {
  const sites = ["a", "b", "c", "d", "e", "f", "g"].map((letter) => ({
    url: `https://${letter}.example.com/`,
    title: `${letter}.example.com`,
  }));

  await savePinnedSites(page, sites);
  await page.reload();
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();

  await page.getByLabel("Site address").fill("h.example.com");
  await page.getByLabel("Site address").press("Enter");

  await expect(pinnedLinks(page)).toHaveCount(8);
  await expect(page.getByRole("button", { name: "Add site" })).toBeDisabled();
  await expect(page.getByLabel("Site address")).toBeDisabled();
  await expect(page.getByText("8 sites is the limit. Remove one to add another.")).toBeVisible();
  await expect(page.getByLabel("Name for h.example.com")).toBeFocused();

  await page.getByRole("button", { name: "Remove a.example.com" }).click();

  await expect(page.getByRole("button", { name: "Add site" })).toBeEnabled();
});

test("adding and renaming stop when the list would be too large to sync", async ({ page }) => {
  // Four long addresses already take more than one synced item holds.
  const sites = ["a", "b", "c", "d"].map((letter) => ({
    url: `https://${letter}.example.com/${"a".repeat(1900)}`,
    title: `${letter}.example.com`,
  }));
  const tooLarge = "Your pinned sites would be too large to sync. Use a shorter address or name.";

  await savePinnedSites(page, sites);
  await page.reload();
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();

  const address = page.getByLabel("Site address");
  await address.fill("e.example.com");
  await address.press("Enter");

  await expect(page.getByText(tooLarge)).toBeVisible();
  await expect(address).toHaveAttribute("aria-invalid", "true");
  await expect(pinnedLinks(page)).toHaveCount(4);

  await address.fill("");

  await expect(page.getByText(tooLarge)).toBeHidden();

  // A longer name is refused and the saved one stays; a shorter one still fits.
  const name = page.getByLabel("Name for a.example.com");
  await name.fill("A much longer name for this site");
  await name.press("Enter");

  await expect(page.getByText(tooLarge)).toBeVisible();
  await expect(name).toHaveValue("a.example.com");
  await expect(address).not.toHaveAttribute("aria-invalid");

  await name.fill("A");
  await name.press("Enter");

  await expect(pinnedLinks(page).first()).toHaveAccessibleName("A");
});

const NOT_SYNCED = "Saved on this device, but not synced to your other devices yet.";

test("Customize says when a change is saved here but sync rejected it", async ({ page }) => {
  await delaySyncReads(page, {});
  await page.goto("/");
  await releaseSyncReads(page);
  await page.evaluate(() => {
    window.failSyncWrites = true;
  });

  await page.getByRole("button", { name: "Customize" }).click();
  const status = page.locator("#sync-status");

  await expect(status).toHaveRole("status");
  await expect(status).toBeHidden();

  await page.getByRole("radio", { name: "Dark", exact: true }).check();

  await expect(status).toBeVisible();
  await expect(status).toHaveText(NOT_SYNCED);

  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    PREFERENCES_KEY,
  );

  expect(saved.theme).toBe("dark");

  // The next write that sync takes clears the message.
  await page.evaluate(() => {
    window.failSyncWrites = false;
  });
  await page.getByRole("radio", { name: "Light", exact: true }).check();

  await expect(status).toBeHidden();

  const synced = await page.evaluate((key) => window.syncData[key], PREFERENCES_KEY);

  expect(synced.theme).toBe("light");
});

test("an older list too large for sync stays local until it is short enough", async ({ page }) => {
  // Kept from before the size limit: four long addresses exceed one synced item.
  const sites = ["a", "b", "c", "d"].map((letter) => ({
    url: `https://${letter}.example.com/${"a".repeat(2000)}`,
    title: `${letter}.example.com`,
  }));

  await delaySyncReads(page, {});
  await savePinnedSites(page, sites);
  await page.reload();
  await releaseSyncReads(page);

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  const status = page.locator("#sync-status");

  await expect(status).toHaveText(NOT_SYNCED);

  // A shorter name is kept here, but the list is still too large to sync.
  const name = page.getByLabel("Name for a.example.com");
  await name.fill("A");
  await name.press("Enter");

  await expect(pinnedLinks(page).first()).toHaveAccessibleName("A");
  await expect(status).toHaveText(NOT_SYNCED);
  expect(await page.evaluate((key) => window.syncData[key], SITES_KEY)).toBeUndefined();

  await page.getByRole("button", { name: "Remove b.example.com" }).click();

  await expect(status).toBeHidden();

  const synced = await page.evaluate((key) => window.syncData[key], SITES_KEY);

  expect(synced.sites.map((site) => site.title)).toEqual(["A", "c.example.com", "d.example.com"]);
});

test("a plain click on a pinned site opens it in this tab", async ({ page }) => {
  await savePinnedSites(page, [{ url: "https://example.com/", title: "Example" }]);
  await page.reload();

  const request = page.waitForRequest((request) => request.isNavigationRequest());
  await pinnedLinks(page).first().click();

  expect((await request).url()).toBe("https://example.com/");
});

// Pinned sites are real links, so the browser itself opens modified and middle clicks elsewhere;
// the page calls no window.open. Headless Chromium does not always report those windows as pages,
// so these tests record the link activation instead: an init script listens on window, after
// any listener the page could add, and notes which link was activated, how, and whether anything
// cancelled the browser's default action.
for (const [name, options, expected] of [
  [
    "a modified click",
    { modifiers: ["ControlOrMeta"] },
    { type: "click", button: 0, tabKey: true },
  ],
  ["a middle click", { button: "middle" }, { type: "auxclick", button: 1, tabKey: false }],
  ["a Shift click", { modifiers: ["Shift"] }, { type: "click", button: 0, shiftKey: true }],
]) {
  test(`${name} on a pinned site opens it elsewhere and stays here`, async ({ page, baseURL }) => {
    const url = new URL("/?pinned", baseURL);

    await page.addInitScript(() => {
      window.linkActivations = [];

      for (const type of ["click", "auxclick"]) {
        window.addEventListener(type, (event) => {
          const link = event.target.closest?.("a");

          if (link) {
            window.linkActivations.push({
              type,
              href: link.href,
              target: link.target,
              button: event.button,
              shiftKey: event.shiftKey,
              tabKey: event.ctrlKey || event.metaKey,
              defaultPrevented: event.defaultPrevented,
            });
          }
        });
      }
    });

    await savePinnedSites(page, [{ url: url.href, title: "Preview" }]);
    await page.reload();
    await pinnedLinks(page).first().click(options);

    await expect.poll(() => page.evaluate(() => window.linkActivations.length)).toBe(1);

    const [activation] = await page.evaluate(() => window.linkActivations);

    expect(activation).toMatchObject({
      ...expected,
      href: url.href,
      target: "",
      defaultPrevented: false,
    });

    // The click left this document in place: its URL and its record of the click are unchanged.
    await expect(page).toHaveURL("/");

    const stillHere = await page.evaluate(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));

      return window.linkActivations.length;
    });

    expect(stillHere).toBe(1);
  });
}
