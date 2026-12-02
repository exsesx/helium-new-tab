let displayedUrl;

// Called only for a chosen photo. Keep its preview visible until decode finishes.
export async function showWallpaperFile(id) {
  if (displayedUrl) {
    URL.revokeObjectURL(displayedUrl);
    displayedUrl = undefined;
  }

  if (!id) {
    return;
  }

  let url;

  try {
    const directory = await navigator.storage.getDirectory();
    const handle = await directory.getFileHandle(id);
    url = URL.createObjectURL(await handle.getFile());
    const image = new Image();
    image.src = url;
    await image.decode();

    const root = document.documentElement;

    if (root.dataset.wallpaper === id) {
      root.style.backgroundImage = `url("${url}")`;
      displayedUrl = url;
    }
  } catch {
    // The preview still works if browser storage was cleared or is unavailable.
  } finally {
    if (url && url !== displayedUrl) {
      URL.revokeObjectURL(url);
    }
  }
}
