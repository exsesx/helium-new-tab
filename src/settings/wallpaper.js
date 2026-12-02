import { applyWallpaper, readWallpaper, useDarkInk, WALLPAPER_KEY } from "../lib/wallpaper.js";
import { showWallpaperFile } from "../lib/wallpaper-file.js";

function resize(bitmap, longestSide) {
  const scale = Math.min(1, longestSide / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(bitmap.width * scale)),
    Math.max(1, Math.round(bitmap.height * scale)),
  );
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  return canvas;
}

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
  const sums = [0, 0, 0];

  for (let i = 0; i < pixels.length; i += 4) {
    sums[0] += pixels[i];
    sums[1] += pixels[i + 1];
    sums[2] += pixels[i + 2];
  }

  return useDarkInk(sums.map((sum) => sum / (size * size)));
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
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Unsupported wallpaper format");
  }

  const bitmap = await createImageBitmap(file);
  const id = crypto.randomUUID();

  try {
    const small = resize(bitmap, 512);
    const darkInk = photoUsesDarkInk(small);
    const preview = await dataUrl(await small.convertToBlob({ type: "image/webp", quality: 0.68 }));
    // Every new tab decodes this file, so a photo larger than the screen is scaled to it.
    // Smaller photos keep their original bytes, color profile, and bit depth.
    const screenSide = Math.round(Math.max(screen.width, screen.height) * devicePixelRatio);
    const blob =
      Math.max(bitmap.width, bitmap.height) > screenSide
        ? await resize(bitmap, screenSide).convertToBlob({ type: "image/webp", quality: 0.9 })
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
  void forgetFile(previous).catch(() => {});
}
