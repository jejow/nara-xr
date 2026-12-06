export async function openSlideImage(page) {
  if (typeof createImageBitmap === "function") {
    try {
      const blob = page.blob || await fetch(page.src).then(response => response.blob());
      return await createImageBitmap(blob);
    } catch {}
  }
  const local = page.blob && URL.createObjectURL(page.blob);
  const image = new Image();
  image.src = local || page.src;
  try {
    await image.decode();
    return image;
  } finally {
    if (local) URL.revokeObjectURL(local);
  }
}
