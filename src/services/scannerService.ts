import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { createWorker, type Worker } from 'tesseract.js';
import type { AppSettings } from '../types/inventory';
import { preprocessTagImageForOcr } from './imageCompressor';

let cachedOcrWorker: Worker | null = null;
let ocrWorkerInitPromise: Promise<Worker> | null = null;

async function getOcrWorker(onProgress?: (pct: number, status: string) => void): Promise<Worker> {
  if (cachedOcrWorker) return cachedOcrWorker;
  if (ocrWorkerInitPromise) return ocrWorkerInitPromise;

  ocrWorkerInitPromise = (async () => {
    onProgress?.(5, 'Inicializando motor OCR local...');
    const worker = await createWorker('spa', 1, {
      logger: (m) => {
        if (m.status && typeof m.progress === 'number') {
          onProgress?.(Math.round(m.progress * 100), m.status);
        }
      },
    });
    cachedOcrWorker = worker;
    return worker;
  })();

  try {
    return await ocrWorkerInitPromise;
  } catch (err) {
    ocrWorkerInitPromise = null;
    throw err;
  }
}

export async function prewarmOcrWorker(): Promise<void> {
  try {
    await getOcrWorker();
  } catch {
    // Silent prewarm failure; user can still trigger manually or use manual entry
  }
}

/**
 * Decodes a barcode from an image Blob/File strictly locally in-browser.
 * Never persists the barcode in catalog/Excel — only returns the transient string.
 */
export async function detectBarcodeFromImage(input: Blob | File): Promise<string | null> {
  // 1. Try native BarcodeDetector first if supported (extremely fast on Android Chrome)
  if ('BarcodeDetector' in globalThis) {
    try {
      const DetectorCtor = (globalThis as unknown as {
        BarcodeDetector: new (opts?: { formats?: string[] }) => {
          detect: (img: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
        };
      }).BarcodeDetector;
      const detector = new DetectorCtor({
        formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'],
      });
      const bitmap = await createImageBitmap(input);
      try {
        const results = await detector.detect(bitmap);
        const found = results.find((r) => r.rawValue && r.rawValue.trim().length > 0);
        if (found?.rawValue) return found.rawValue.trim();
      } finally {
        bitmap.close();
      }
    } catch {
      // Fallback to ZXing below
    }
  }

  // 2. Fallback to @zxing/browser
  const reader = new BrowserMultiFormatReader();
  const url = URL.createObjectURL(input);
  try {
    const result = await reader.decodeFromImageUrl(url);
    const text = result.getText()?.trim();
    return text || null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Starts continuous local barcode scanning on a <video> element.
 */
export async function startLiveBarcodeCamera(
  videoEl: HTMLVideoElement,
  onDetected: (barcode: string) => void,
  onError?: (err: unknown) => void,
): Promise<IScannerControls> {
  const reader = new BrowserMultiFormatReader();
  try {
    const controls = await reader.decodeFromConstraints(
      {
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      },
      videoEl,
      (result, err) => {
        if (result) {
          const text = result.getText()?.trim();
          if (text) onDetected(text);
        } else if (err && err.name !== 'NotFoundException') {
          onError?.(err);
        }
      },
    );
    return controls;
  } catch (err) {
    onError?.(err);
    throw err;
  }
}

/**
 * Runs local OCR (either optional LAN/local OCR server if configured, or local in-browser Tesseract.js).
 */
export async function recognizeTagTextLocal(
  input: Blob | File,
  settings: Pick<AppSettings, 'useLocalOcrEndpoint' | 'localOcrEndpoint'>,
  onProgress?: (pct: number, status: string) => void,
): Promise<string> {
  if (settings.useLocalOcrEndpoint && settings.localOcrEndpoint.trim()) {
    try {
      onProgress?.(20, 'Consultando OCR en red local...');
      const form = new FormData();
      form.append('file', input, 'tag.jpg');
      const res = await fetch(settings.localOcrEndpoint.trim(), {
        method: 'POST',
        body: form,
      });
      if (res.ok) {
        const data = (await res.json()) as { text?: string; rawText?: string };
        const text = (data.text ?? data.rawText ?? '').trim();
        if (text) {
          onProgress?.(100, 'OCR local completado');
          return text;
        }
      }
    } catch {
      // Fallback seamlessly to in-browser Tesseract.js
      onProgress?.(25, 'Servidor local no disponible; usando OCR integrado...');
    }
  }

  onProgress?.(15, 'Preprocesando imagen de etiqueta...');
  const enhanced = await preprocessTagImageForOcr(input);
  const worker = await getOcrWorker(onProgress);
  onProgress?.(60, 'Leyendo texto de etiqueta...');
  const {
    data: { text },
  } = await worker.recognize(enhanced);
  onProgress?.(100, 'Lectura completada');
  return text ?? '';
}
