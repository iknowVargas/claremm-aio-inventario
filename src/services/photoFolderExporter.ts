import JSZip from 'jszip';
import type { ProductPhotoRecord } from '../types/inventory';

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

/**
 * Packages all captured .jpg product photos (<= 100 KB each) into a downloadable .zip folder.
 */
export async function downloadPhotosAsZip(
  photos: ProductPhotoRecord[],
  zipFilename = 'Fotos_CLAREMM26.zip',
): Promise<number> {
  if (photos.length === 0) {
    throw new Error('No hay fotos de producto capturadas en esta sesión.');
  }

  const zip = new JSZip();
  const folder = zip.folder('Fotos_CLAREMM26');
  if (!folder) {
    throw new Error('No se pudo crear la carpeta dentro del archivo ZIP.');
  }

  for (const photo of photos) {
    folder.file(photo.photoKey, photo.blob, { binary: true });
  }

  const content = await zip.generateAsync({
    type: 'blob',
    compression: 'STORE', // JPEGs are already compressed <= 100KB
  });

  const url = URL.createObjectURL(content);
  const a = document.createElement('a');
  a.href = url;
  a.download = zipFilename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  return photos.length;
}

/**
 * Writes all .jpg product photos directly into a user-chosen local directory
 * on browsers that support the File System Access API (Chrome/Edge desktop/Android).
 */
export async function exportPhotosToLocalDirectory(
  photos: ProductPhotoRecord[],
): Promise<number> {
  if (!supportsDirectoryPicker()) {
    throw new Error('Tu navegador no soporta escritura directa a carpeta; usa descarga ZIP.');
  }
  if (photos.length === 0) {
    throw new Error('No hay fotos de producto capturadas en esta sesión.');
  }

  const picker = (
    window as unknown as {
      showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<{
        getFileHandle: (
          name: string,
          opts?: { create?: boolean },
        ) => Promise<{
          createWritable: () => Promise<{
            write: (data: Blob) => Promise<void>;
            close: () => Promise<void>;
          }>;
        }>;
      }>;
    }
  ).showDirectoryPicker;

  const dirHandle = await picker({ mode: 'readwrite' });

  for (const photo of photos) {
    const fileHandle = await dirHandle.getFileHandle(photo.photoKey, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(photo.blob);
    await writable.close();
  }

  return photos.length;
}
