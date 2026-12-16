/**
 * Recadre une photo au carré (centre), la réduit à `size` px et la renvoie en data URL JPEG
 * sous `maxBytes` (l'API refuse au-delà de 150 Ko). La photo d'origine ne quitte jamais l'appareil.
 */
export async function squareAvatar(file: File, size = 320, maxBytes = 140_000): Promise<string> {
  if (!/^image\//.test(file.type)) throw new Error('Choisissez une image.');
  const bitmap = await loadBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - side) / 2;
  const sy = (bitmap.height - side) / 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Image illisible.');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
  if ('close' in bitmap) bitmap.close();
  for (const q of [0.86, 0.78, 0.68, 0.56, 0.45]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length * 0.75 <= maxBytes) return url;
  }
  throw new Error('Image trop lourde.');
}

async function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* repli <img> ci-dessous (HEIC non pris en charge, vieux Safari…) */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new Error('Format d’image non pris en charge.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
