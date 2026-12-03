import { applyWallpaper, readWallpaper, useDarkInk, WALLPAPER_KEY } from "../lib/wallpaper.js";
import { showWallpaperFile } from "../lib/wallpaper-file.js";

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
// Transparent parts show the page color (index.html). Ink that suits both white and the
// darkest --dark-bg, the blended #1e2020, also suits every page color between them.
const LIGHT_BACKING = [255, 255, 255];
const DARK_BACKING = [30, 32, 32];

function scale(bitmap, ratio) {
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(bitmap.width * ratio)),
    Math.max(1, Math.round(bitmap.height * ratio)),
  );
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  return canvas;
}

// Returns undefined when the ink depends on the appearance behind transparent parts, so the
// page keeps the theme's own text colors.
function photoUsesDarkInk(canvas) {
  const size = 16;
  const sample = new OffscreenCanvas(size, size).getContext("2d");
  sample.drawImage(
    canvas,
    canvas.width / 4,
    canvas.height / 3,
    canvas.width / 2,
    canvas.height / 3,
    0,
    0,
    size,
    size,
  );
  const pixels = sample.getImageData(0, 0, size, size).data;
  const count = size * size;
  const sums = [0, 0, 0];
  let coverage = 0;

  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255;
    sums[0] += pixels[i] * alpha;
    sums[1] += pixels[i + 1] * alpha;
    sums[2] += pixels[i + 2] * alpha;
    coverage += alpha;
  }

  const onBacking = (backing) =>
    useDarkInk(sums.map((sum, channel) => (sum + (count - coverage) * backing[channel]) / count));
  const onLight = onBacking(LIGHT_BACKING);

  return onLight === onBacking(DARK_BACKING) ? onLight : undefined;
}

function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function forgetFile(id) {
  if (id) {
    const directory = await navigator.storage.getDirectory();
    await directory.removeEntry(id);
  }
}

async function freezeIfAnimated(file, bitmap) {
  if (file.type === "image/jpeg") {
    return file;
  }

  const decoder = new ImageDecoder({ data: file.stream(), type: file.type });

  try {
    await decoder.tracks.ready;

    if (!Array.from(decoder.tracks).some((track) => track.animated)) {
      return file;
    }

    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d").drawImage(bitmap, 0, 0);

    return canvas.convertToBlob({ type: "image/png" });
  } finally {
    decoder.close();
  }
}

export async function saveWallpaper(file) {
  if (!PHOTO_TYPES.includes(file.type)) {
    throw new Error("Unsupported wallpaper format");
  }

  const bitmap = await createImageBitmap(file);
  const id = crypto.randomUUID();

  try {
    const small = scale(bitmap, Math.min(1, 512 / Math.max(bitmap.width, bitmap.height)));
    const darkInk = photoUsesDarkInk(small);
    const preview = await dataUrl(await small.convertToBlob({ type: "image/webp", quality: 0.68 }));
    // Every new tab decodes this file, so pixels the screen cannot show cost memory for nothing.
    // Scaling the shorter side to the screen's longer side keeps `cover` sharp in any
    // orientation. PNG keeps the scaled copy lossless and transparent; WebP at quality 1 is not
    // lossless in Chromium. Smaller photos keep their original bytes, profile, and bit depth.
    const screenSide = Math.round(Math.max(screen.width, screen.height) * devicePixelRatio);
    const shorterSide = Math.min(bitmap.width, bitmap.height);
    const blob =
      shorterSide > screenSide
        ? await scale(bitmap, screenSide / shorterSide).convertToBlob({ type: "image/png" })
        : await freezeIfAnimated(file, bitmap);
    const directory = await navigator.storage.getDirectory();
    const handle = await directory.getFileHandle(id, { create: true });
    const writer = await handle.createWritable();
    await writer.write(blob);
    await writer.close();

    const previous = getSavedWallpaper()?.id;
    const stored = JSON.stringify({ id, preview, darkInk });
    localStorage.setItem(WALLPAPER_KEY, stored);
    applyWallpaper(stored);
    await showWallpaperFile(id);
    // A file left behind only costs disk space; the record no longer points to it.
    await forgetFile(previous).catch(() => {});
  } catch (error) {
    await forgetFile(id).catch(() => {});
    throw error;
  } finally {
    bitmap.close();
  }
}

export function getSavedWallpaper() {
  try {
    return readWallpaper(localStorage.getItem(WALLPAPER_KEY));
  } catch {
    // Storage may be disabled, which reads as no saved photo.
    return undefined;
  }
}

export function setWallpaperActive(photo, active) {
  const stored = JSON.stringify({ ...photo, inactive: !active });
  localStorage.setItem(WALLPAPER_KEY, stored);
  applyWallpaper(stored);
  void showWallpaperFile(active ? photo.id : undefined);
}

export function clearWallpaper() {
  const previous = getSavedWallpaper()?.id;
  localStorage.removeItem(WALLPAPER_KEY);
  applyWallpaper(null);
  void showWallpaperFile();
  // The record is already gone, so a file left behind only costs disk space.
  void forgetFile(previous).catch(() => {});
}
