import { expect, test } from "bun:test";
import { readWallpaper, useDarkInk } from "../src/lib/wallpaper.js";

const id = "0b2a5c4e-1f3d-4c7a-9e8b-6d5f4a3b2c1d";
const preview = "data:image/webp;base64,UklGRg==";

test("accepts only a well-formed photo record", () => {
  const valid = JSON.stringify({ id, preview, darkInk: true });

  expect(readWallpaper(valid)).toEqual({ id, preview, darkInk: true });

  expect(readWallpaper(JSON.stringify({ id: "../x", preview }))).toBeUndefined();
  expect(
    readWallpaper(JSON.stringify({ id, preview: "data:image/png;base64,iVBORw==" })),
  ).toBeUndefined();
  expect(readWallpaper(JSON.stringify({ id, preview: `${preview}") ; url("x` }))).toBeUndefined();
  expect(readWallpaper("{not json")).toBeUndefined();
  expect(readWallpaper(null)).toBeUndefined();
});

test("picks black text on light colors and white text on dark ones", () => {
  expect(useDarkInk([255, 255, 255])).toBe(true);
  expect(useDarkInk([0, 0, 0])).toBe(false);

  // Black and white contrast equally at about #777777.
  expect(useDarkInk([119, 119, 119])).toBe(true);
  expect(useDarkInk([117, 117, 117])).toBe(false);
});
