import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { createWorker, PSM, type Worker } from 'tesseract.js';
import { mergeParsedTagResults, parseTagText } from '../engine/tagParser';
import type { AppSettings, ParsedTagData } from '../types/inventory';
import {
  preprocessTagImageAdaptiveBinary,
  preprocessTagImageForOcr,
} from './imageCompressor';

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
      onProgress?.(25, 'Servidor local no disponible; usando OCR integrado...');
    }
  }

  onProgress?.(15, 'Preprocesando imagen (auto-contraste y nitidez)...');
  const enhanced = await preprocessTagImageForOcr(input);
  const worker = await getOcrWorker(onProgress);
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
  onProgress?.(55, 'Leyendo etiqueta (Pasada 1)...');
  const {
    data: { text },
  } = await worker.recognize(enhanced);
  onProgress?.(100, 'Lectura completada');
  return text ?? '';
}

export interface TagExtractionOutcome {
  parsed: ParsedTagData;
  passesUsed: 1 | 2;
  usedLanEndpoint: boolean;
}

/**
 * Dual-pass local OCR + structured retail tag extraction:
 * Pass 1: Contrast-stretched + sharpened image (PSM.AUTO)
 * Pass 2 (only if fields are missing or low-confidence): Otsu binarized image (PSM.SPARSE_TEXT)
 */
export async function extractTagStructuredLocal(
  input: Blob | File,
  settings: AppSettings,
  onProgress?: (pct: number, status: string) => void,
): Promise<TagExtractionOutcome> {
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
          onProgress?.(100, 'OCR en red local completado');
          return {
            parsed: parseTagText(text, settings),
            passesUsed: 1,
            usedLanEndpoint: true,
          };
        }
      }
    } catch {
      onProgress?.(20, 'Servidor local no disponible; usando OCR en dispositivo...');
    }
  }

  onProgress?.(15, 'Pasada 1: auto-contraste y nitidez...');
  const pass1Image = await preprocessTagImageForOcr(input);
  const worker = await getOcrWorker((pct, status) => {
    onProgress?.(Math.min(55, Math.max(20, Math.round(pct * 0.55))), status);
  });

  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
  onProgress?.(45, 'Pasada 1: extrayendo estilo, color, talla y precio...');
  const res1 = await worker.recognize(pass1Image);
  const parsed1 = parseTagText(res1.data.text ?? '', settings);

  const needsSecondPass =
    !parsed1.estilo ||
    !parsed1.color ||
    !parsed1.rawSize ||
    parsed1.precioVenta === null ||
    parsed1.fieldConfidence.estilo === 'low' ||
    parsed1.fieldConfidence.color === 'low';

  if (!needsSecondPass) {
    onProgress?.(100, 'Extracción completa en 1 pasada');
    return {
      parsed: parsed1,
      passesUsed: 1,
      usedLanEndpoint: false,
    };
  }

  onProgress?.(65, 'Pasada 2: binarización adaptativa (texto disperso)...');
  const pass2Image = await preprocessTagImageAdaptiveBinary(input);
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  onProgress?.(85, 'Pasada 2: recuperando campos faltantes...');
  const res2 = await worker.recognize(pass2Image);
  const parsed2 = parseTagText(res2.data.text ?? '', settings);
  const merged = mergeParsedTagResults(parsed1, parsed2);

  onProgress?.(100, 'Extracción dual completada');
  return {
    parsed: merged,
    passesUsed: 2,
    usedLanEndpoint: false,
  };
}
