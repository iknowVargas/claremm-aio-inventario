import { useEffect, useRef, useState } from 'react';
import { X, ScanBarcode } from 'lucide-react';
import type { IScannerControls } from '@zxing/browser';
import { startLiveBarcodeCamera } from '../services/scannerService';

interface BarcodeModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (barcode: string) => void;
}

export function BarcodeModal({ open, onClose, onDetected }: BarcodeModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    let controls: IScannerControls | null = null;
    let cancelled = false;

    const run = async () => {
      if (!videoRef.current) return;
      try {
        controls = await startLiveBarcodeCamera(
          videoRef.current,
          (code) => {
            if (cancelled) return;
            cancelled = true;
            controls?.stop();
            setError('');
            onDetected(code);
          },
          () => {
            // Ignore frame-by-frame decode misses
          },
        );
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? `No se pudo abrir la cámara: ${err.message}`
              : 'No se pudo acceder a la cámara para leer el código de barras.',
          );
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, [open, onDetected]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-slate-900 text-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <ScanBarcode className="h-5 w-5 text-sky-400" />
            <span className="font-semibold">Escáner de Código de Barras (Sesión)</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Cerrar escáner"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="relative aspect-[4/3] w-full bg-black">
          <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-28 w-4/5 rounded-xl border-2 border-sky-400/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          </div>
        </div>

        <div className="p-4 text-xs text-slate-300">
          {error ? (
            <p className="rounded-lg bg-rose-950/80 p-2.5 text-rose-200">{error}</p>
          ) : (
            <p>
              Apunta al código de barras de la etiqueta. Solo se usa temporalmente en esta sesión
              para autocompletar estilos repetidos y <strong>no se guarda en el Excel</strong>.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
