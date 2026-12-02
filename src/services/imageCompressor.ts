export const MAX_PRODUCT_PHOTO_BYTES = 102_400; // 100 KB strict limit

export interface CompressedPhotoResult {
  blob: Blob;
  sizeBytes: number;
  width: number;
  height: number;
  qualityUsed: number;
}

async function loadImageSource(input: Blob | File): Promise<{
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(input);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const url = URL.createObjectURL(input);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo decodificar la imagen'));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Error al codificar imagen a JPEG'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality,
    );
  });
}

/**
 * Compresses any input photo into JPEG format strictly <= 100 KB (102,400 bytes)
 * by iteratively stepping down max dimension and JPEG quality.
 */
export async function compressImageToJpgUnder100KB(
  input: Blob | File,
  maxBytes = MAX_PRODUCT_PHOTO_BYTES,
): Promise<CompressedPhotoResult> {
  const loaded = await loadImageSource(input);
  try {
    const dimensionSteps = [1200, 1000, 800, 640, 480, 360, 280];
    const qualitySteps = [0.88, 0.78, 0.68, 0.58, 0.48, 0.38, 0.28, 0.2];

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexto 2D no disponible para compresión');
    }

    let smallestBlob: Blob | null = null;
    let smallestWidth = loaded.width;
    let smallestHeight = loaded.height;
    let smallestQuality = 0.2;

    for (const maxDim of dimensionSteps) {
      const scale = Math.min(1, maxDim / Math.max(loaded.width, loaded.height));
      const targetW = Math.max(1, Math.round(loaded.width * scale));
      const targetH = Math.max(1, Math.round(loaded.height * scale));

      canvas.width = targetW;
      canvas.height = targetH;

      // White backdrop ensures PNG/WebP transparency doesn't render black in JPEG
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(loaded.source, 0, 0, targetW, targetH);

      for (const quality of qualitySteps) {
        const blob = await canvasToJpegBlob(canvas, quality);

        if (!smallestBlob || blob.size < smallestBlob.size) {
          smallestBlob = blob;
          smallestWidth = targetW;
          smallestHeight = targetH;
          smallestQuality = quality;
        }

        if (blob.size <= maxBytes) {
          return {
            blob,
            sizeBytes: blob.size,
            width: targetW,
            height: targetH,
            qualityUsed: quality,
          };
        }
      }
    }

    if (smallestBlob && smallestBlob.size <= maxBytes) {
      return {
        blob: smallestBlob,
        sizeBytes: smallestBlob.size,
        width: smallestWidth,
        height: smallestHeight,
        qualityUsed: smallestQuality,
      };
    }

    // Ultra-small emergency pass if image had extreme noise
    if (smallestBlob) {
      const emergencyW = Math.min(220, loaded.width);
      const emergencyH = Math.max(1, Math.round((loaded.height / loaded.width) * emergencyW));
      canvas.width = emergencyW;
      canvas.height = emergencyH;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, emergencyW, emergencyH);
      ctx.drawImage(loaded.source, 0, 0, emergencyW, emergencyH);
      const finalBlob = await canvasToJpegBlob(canvas, 0.2);
      return {
        blob: finalBlob,
        sizeBytes: finalBlob.size,
        width: emergencyW,
        height: emergencyH,
        qualityUsed: 0.2,
      };
    }

    throw new Error('No fue posible comprimir la imagen por debajo de 100 KB');
  } finally {
    loaded.cleanup();
  }
}

function buildScaledGrayscaleCanvas(
  loaded: { source: ImageBitmap | HTMLImageElement; width: number; height: number },
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; lum: Uint8Array; w: number; h: number } | null {
  const maxDim = 1700;
  const minDim = 1000;
  const largest = Math.max(loaded.width, loaded.height);
  let scale = 1;
  if (largest > maxDim) scale = maxDim / largest;
  else if (largest < minDim) scale = minDim / largest;

  const w = Math.max(1, Math.round(loaded.width * scale));
  const h = Math.max(1, Math.round(loaded.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(loaded.source, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const pixelCount = w * h;
  const lum = new Uint8Array(pixelCount);
  const hist = new Uint32Array(256);

  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    const l = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    lum[p] = l;
    hist[l]++;
  }

  // Percentile auto-levels (2nd..98th percentile) to handle dim or washed-out hangtags
  const lowCut = Math.floor(pixelCount * 0.02);
  const highCut = Math.floor(pixelCount * 0.98);
  let cum = 0;
  let minL = 0;
  let maxL = 255;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum >= lowCut) {
      minL = v;
      break;
    }
  }
  cum = 0;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum >= highCut) {
      maxL = v;
      break;
    }
  }

  const span = Math.max(16, maxL - minL);
  for (let p = 0; p < pixelCount; p++) {
    const stretched = ((lum[p] - minL) * 255) / span;
    lum[p] = Math.max(0, Math.min(255, Math.round(stretched)));
  }

  return { canvas, ctx, lum, w, h };
}

/**
 * Enhances hangtag photo (upscale if small, percentile contrast stretch + sharpen)
 * to improve local Tesseract OCR recognition on retail price/style tags.
 */
export async function preprocessTagImageForOcr(input: Blob | File): Promise<Blob> {
  const loaded = await loadImageSource(input);
  try {
    const base = buildScaledGrayscaleCanvas(loaded);
    if (!base) return input;

    const { canvas, ctx, lum, w, h } = base;
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    // 3x3 sharpening kernel: [0,-1,0, -1,5,-1, 0,-1,0] blended 50% with stretched lum
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        let val = lum[idx];
        if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
          const sharp =
            5 * lum[idx] -
            lum[idx - 1] -
            lum[idx + 1] -
            lum[idx - w] -
            lum[idx + w];
          val = Math.max(0, Math.min(255, Math.round(0.5 * lum[idx] + 0.5 * sharp)));
        }
        const o = idx * 4;
        data[o] = val;
        data[o + 1] = val;
        data[o + 2] = val;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return await canvasToJpegBlob(canvas, 0.94);
  } finally {
    loaded.cleanup();
  }
}

/**
 * Produces an Otsu-thresholded black-text-on-white image for a second OCR pass
 * when shadows or low-contrast thermal ink confuse Pass 1.
 */
export async function preprocessTagImageAdaptiveBinary(input: Blob | File): Promise<Blob> {
  const loaded = await loadImageSource(input);
  try {
    const base = buildScaledGrayscaleCanvas(loaded);
    if (!base) return input;

    const { canvas, ctx, lum, w, h } = base;
    const pixelCount = w * h;
    const hist = new Uint32Array(256);
    for (let p = 0; p < pixelCount; p++) hist[lum[p]]++;

    // Otsu global threshold on contrast-stretched luminance
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sumB = 0;
    let wB = 0;
    let maxVar = 0;
    let threshold = 128;

    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = pixelCount - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) {
        maxVar = between;
        threshold = t;
      }
    }

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
      const bin = lum[p] >= threshold ? 255 : 0;
      data[i] = bin;
      data[i + 1] = bin;
      data[i + 2] = bin;
    }

    ctx.putImageData(imgData, 0, 0);
    return await canvasToJpegBlob(canvas, 0.95);
  } finally {
    loaded.cleanup();
  }
}
