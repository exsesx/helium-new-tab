export const WALLPAPER_KEY = "helium-tab-wallpaper";

export function readWallpaper(stored) {
  let photo;

  try {
    photo = JSON.parse(stored);
  } catch {
    // An unreadable record falls back to the user's color or appearance.
  }

  if (
    typeof photo?.id === "string" &&
    /^[a-f0-9-]{36}$/.test(photo.id) &&
    typeof photo.preview === "string" &&
    /^data:image\/webp;base64,[a-z0-9+/=]+$/i.test(photo.preview)
  ) {
    return photo;
  }
}

export function applyWallpaper(stored) {
  const root = document.documentElement;
  const photo = readWallpaper(stored);

  if (photo && !photo.inactive) {
    root.dataset.wallpaper = photo.id;

    if (typeof photo.darkInk === "boolean") {
      root.dataset.photoInk = photo.darkInk ? "dark" : "light";
    } else {
      delete root.dataset.photoInk;
    }

    root.style.backgroundImage = `url("${photo.preview}")`;
  } else {
    delete root.dataset.wallpaper;
    delete root.dataset.photoInk;
    root.style.removeProperty("background-image");
  }
}

const EQUAL_CONTRAST_LUMINANCE = 0.179;

export function useDarkInk(rgb) {
  const [r, g, b] = rgb.map((byte) => {
    const channel = byte / 255;

    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });

  return r * 0.2126 + g * 0.7152 + b * 0.0722 > EQUAL_CONTRAST_LUMINANCE;
}
