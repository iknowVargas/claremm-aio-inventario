import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_LETTER_EQUIVALENCES,
  DEFAULT_LINEA_RULES,
} from '../data/aioCatalog';
import type {
  AppSettings,
  CapturedPiece,
  LetterSizeEquivalence,
  LineaRule,
  ProductPhotoRecord,
  SessionBarcodeTemplate,
} from '../types/inventory';

interface ClaremmDbSchema extends DBSchema {
  pieces: {
    key: string;
    value: CapturedPiece;
    indexes: {
      'by-created': number;
      'by-photoKey': string;
    };
  };
  photos: {
    key: string;
    value: ProductPhotoRecord;
  };
  config: {
    key: string;
    value: unknown;
  };
}

const DB_NAME = 'claremm26_inventory_db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<ClaremmDbSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<ClaremmDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<ClaremmDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('pieces')) {
          const pieceStore = db.createObjectStore('pieces', { keyPath: 'id' });
          pieceStore.createIndex('by-created', 'createdAt');
          pieceStore.createIndex('by-photoKey', 'photoKey');
        }
        if (!db.objectStoreNames.contains('photos')) {
          db.createObjectStore('photos', { keyPath: 'photoKey' });
        }
        if (!db.objectStoreNames.contains('config')) {
          db.createObjectStore('config');
        }
      },
    });
  }
  return dbPromise;
}

// --- Captured Pieces ---
export async function getAllPieces(): Promise<CapturedPiece[]> {
  const db = await getDb();
  const list = await db.getAllFromIndex('pieces', 'by-created');
  return list.reverse(); // newest first
}

export async function savePiece(piece: CapturedPiece): Promise<void> {
  const db = await getDb();
  await db.put('pieces', piece);
}

export async function savePiecesBulk(pieces: CapturedPiece[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('pieces', 'readwrite');
  for (const p of pieces) {
    await tx.store.put(p);
  }
  await tx.done;
}

export async function deletePiece(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('pieces', id);
}

export async function clearAllPiecesAndPhotos(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['pieces', 'photos'], 'readwrite');
  await tx.objectStore('pieces').clear();
  await tx.objectStore('photos').clear();
  await tx.done;
  clearSessionBarcodeCache();
}

// --- Product Photos (<= 100 KB JPG Blobs in session local storage) ---
export async function getPhotoByKey(photoKey: string): Promise<ProductPhotoRecord | undefined> {
  const db = await getDb();
  return db.get('photos', photoKey);
}

export async function getAllPhotos(): Promise<ProductPhotoRecord[]> {
  const db = await getDb();
  return db.getAll('photos');
}

export async function savePhotoRecord(record: ProductPhotoRecord): Promise<void> {
  const db = await getDb();
  await db.put('photos', record);
}

export async function deletePhotoRecord(photoKey: string): Promise<void> {
  const db = await getDb();
  await db.delete('photos', photoKey);
}

// --- Configurable Rules & Settings ---
export async function loadLineaRules(): Promise<LineaRule[]> {
  const db = await getDb();
  const saved = (await db.get('config', 'lineaRules')) as LineaRule[] | undefined;
  if (saved && Array.isArray(saved) && saved.length > 0) {
    return saved;
  }
  return DEFAULT_LINEA_RULES;
}

export async function saveLineaRules(rules: LineaRule[]): Promise<void> {
  const db = await getDb();
  await db.put('config', rules, 'lineaRules');
}

export async function loadLetterEquivalences(): Promise<LetterSizeEquivalence[]> {
  const db = await getDb();
  const saved = (await db.get('config', 'letterEquivalences')) as
    | LetterSizeEquivalence[]
    | undefined;
  if (saved && Array.isArray(saved) && saved.length > 0) {
    return saved;
  }
  return DEFAULT_LETTER_EQUIVALENCES;
}

export async function saveLetterEquivalences(eqs: LetterSizeEquivalence[]): Promise<void> {
  const db = await getDb();
  await db.put('config', eqs, 'letterEquivalences');
}

export async function loadAppSettings(): Promise<AppSettings> {
  const db = await getDb();
  const saved = (await db.get('config', 'appSettings')) as Partial<AppSettings> | undefined;
  return {
    ...DEFAULT_APP_SETTINGS,
    ...(saved ?? {}),
  };
}

export async function saveAppSettings(settings: AppSettings): Promise<void> {
  const db = await getDb();
  await db.put('config', settings, 'appSettings');
}

// --- Ephemeral Session-Only Barcode Lookup (NEVER exported or stored in catalog) ---
const SESSION_BARCODE_STORAGE_KEY = 'claremm26_ephemeral_barcodes_v1';
const ephemeralBarcodeMap = new Map<string, SessionBarcodeTemplate>();

function hydrateSessionBarcodes(): void {
  if (ephemeralBarcodeMap.size > 0) return;
  try {
    const raw = sessionStorage.getItem(SESSION_BARCODE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, SessionBarcodeTemplate>;
    for (const [k, v] of Object.entries(parsed)) {
      ephemeralBarcodeMap.set(k, v);
    }
  } catch {
    // Ignore storage unavailability
  }
}

export function getSessionBarcodeTemplate(barcode: string): SessionBarcodeTemplate | undefined {
  hydrateSessionBarcodes();
  return ephemeralBarcodeMap.get(barcode.trim());
}

export function setSessionBarcodeTemplate(
  barcode: string,
  template: SessionBarcodeTemplate,
): void {
  const clean = barcode.trim();
  if (!clean) return;
  hydrateSessionBarcodes();
  ephemeralBarcodeMap.set(clean, template);
  try {
    const obj: Record<string, SessionBarcodeTemplate> = {};
    for (const [k, v] of ephemeralBarcodeMap.entries()) {
      obj[k] = v;
    }
    sessionStorage.setItem(SESSION_BARCODE_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore quota errors
  }
}

export function clearSessionBarcodeCache(): void {
  ephemeralBarcodeMap.clear();
  try {
    sessionStorage.removeItem(SESSION_BARCODE_STORAGE_KEY);
  } catch {
    // Ignore
  }
}
