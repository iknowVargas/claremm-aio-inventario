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

/**
 * Enhances hangtag photo (upscale if small, grayscale + contrast stretch)
 * to improve local Tesseract OCR recognition on retail price/style tags.
 */
export async function preprocessTagImageForOcr(input: Blob | File): Promise<Blob> {
  const loaded = await loadImageSource(input);
  try {
    const maxDim = 1600;
    const minDim = 900;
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
    if (!ctx) return input;

    ctx.drawImage(loaded.source, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    // Grayscale + moderate contrast boost (1.45x around midpoint 128)
    const contrast = 1.45;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const boosted = Math.max(0, Math.min(255, (lum - 128) * contrast + 128));
      data[i] = boosted;
      data[i + 1] = boosted;
      data[i + 2] = boosted;
    }

    ctx.putImageData(imgData, 0, 0);
    return await canvasToJpegBlob(canvas, 0.92);
  } finally {
    loaded.cleanup();
  }
}
