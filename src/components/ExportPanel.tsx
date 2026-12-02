import { useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  FileSpreadsheet,
  FolderOutput,
  Trash2,
  Upload,
} from 'lucide-react';
import { downloadInventoryExcel, importExcelToPieces } from '../services/excelExporter';
import {
  downloadPhotosAsZip,
  exportPhotosToLocalDirectory,
  supportsDirectoryPicker,
} from '../services/photoFolderExporter';
import type {
  AppSettings,
  CapturedPiece,
  ConsolidatedInventoryRow,
  ProductPhotoRecord,
} from '../types/inventory';

interface ExportPanelProps {
  consolidatedRows: ConsolidatedInventoryRow[];
  photos: ProductPhotoRecord[];
  settings: AppSettings;
  onImportPieces: (pieces: CapturedPiece[]) => Promise<void>;
  onClearSession: () => Promise<void>;
}

export function ExportPanel({
  consolidatedRows,
  photos,
  settings,
  onImportPieces,
  onClearSession,
}: ExportPanelProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const summary = useMemo(() => {
    const bySub = new Map<string, { styles: number; pieces: number; value: number }>();
    const byMarca = new Map<string, { styles: number; pieces: number; value: number }>();

    for (const r of consolidatedRows) {
      const subKey = r.sublinea || 'SIN SUBLINEA';
      const s = bySub.get(subKey) ?? { styles: 0, pieces: 0, value: 0 };
      s.styles += 1;
      s.pieces += r.totalExistencia;
      s.value += r.precioVenta * r.totalExistencia;
      bySub.set(subKey, s);

      const mKey = r.marca || 'SIN MARCA';
      const m = byMarca.get(mKey) ?? { styles: 0, pieces: 0, value: 0 };
      m.styles += 1;
      m.pieces += r.totalExistencia;
      m.value += r.precioVenta * r.totalExistencia;
      byMarca.set(mKey, m);
    }

    return {
      sublineas: [...bySub.entries()].sort((a, b) => b[1].pieces - a[1].pieces),
      marcas: [...byMarca.entries()].sort((a, b) => b[1].pieces - a[1].pieces),
      totalPieces: consolidatedRows.reduce((a, b) => a + b.totalExistencia, 0),
      totalValue: consolidatedRows.reduce((a, b) => a + b.precioVenta * b.totalExistencia, 0),
    };
  }, [consolidatedRows]);

  const over100KbCount = useMemo(
    () => photos.filter((p) => p.sizeBytes > 102_400).length,
    [photos],
  );

  async function handleDownloadExcel() {
    if (consolidatedRows.length === 0) {
      setMessage({ type: 'err', text: 'No hay productos capturados para exportar.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await downloadInventoryExcel(
        consolidatedRows,
        'Inventario_Estructurado_AIO_CLAREMM26.xlsx',
      );
      setMessage({
        type: 'ok',
        text: `Excel generado: Inventario_Estructurado_AIO_CLAREMM26.xlsx (${consolidatedRows.length} estilos consolidados, ${summary.totalPieces} piezas).`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error al generar el Excel.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadZip() {
    setBusy(true);
    setMessage(null);
    try {
      const count = await downloadPhotosAsZip(photos, 'Fotos_CLAREMM26.zip');
      setMessage({
        type: 'ok',
        text: `Carpeta ZIP descargada con ${count} fotos .jpg (todas ≤ 100 KB).`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error al generar el ZIP de fotos.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDirectFolderWrite() {
    setBusy(true);
    setMessage(null);
    try {
      const count = await exportPhotosToLocalDirectory(photos);
      setMessage({
        type: 'ok',
        text: `Se guardaron ${count} archivos .jpg directamente en la carpeta seleccionada.`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Operación cancelada o no soportada.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleImportExcel(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      const buffer = await file.arrayBuffer();
      const imported = await importExcelToPieces(buffer, settings);
      await onImportPieces(imported);
      setMessage({
        type: 'ok',
        text: `Se importaron ${imported.length} registros de tallas desde ${file.name} sin sobrescribir los actuales.`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error al leer el archivo Excel.',
      });
    } finally {
      setBusy(false);
      if (importInputRef.current) importInputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-4 pb-20">
      {message && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold ${
            message.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{message.text}</span>
        </div>
      )}

      {/* Main Export Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {/* Excel Export */}
        <section className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <div className="flex items-center gap-2 text-emerald-700">
              <FileSpreadsheet className="h-5 w-5" />
              <h2 className="text-base font-extrabold text-slate-900">
                1. Archivo Excel Estructurado AIO
              </h2>
            </div>
            <p className="mt-1.5 text-xs text-slate-600">
              Genera <code className="font-mono font-bold">Inventario_Estructurado_AIO_CLAREMM26.xlsx</code>{' '}
              con hoja <strong>&ldquo;Inventario Calzado&rdquo;</strong> (columnas exactas{' '}
              <code>A:BU</code>, matriz <code>1.0</code> a <code>42.0</code>,{' '}
              <code>=SUM(U:BT)</code> y <code>TOTAL GENERAL</code>) y hoja{' '}
              <strong>&ldquo;Resumen Inventario&rdquo;</strong> con fórmulas dinámicas{' '}
              <code>COUNTIF</code>, <code>SUMIF</code> y <code>SUMPRODUCT</code>.
            </p>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDownloadExcel()}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              <FileSpreadsheet className="h-4 w-4" />
              Descargar .XLSX AIO
            </button>

            <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-3 text-xs font-bold text-slate-700 hover:bg-slate-100">
              <Upload className="h-4 w-4" />
              Importar .XLSX
              <input
                ref={importInputRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => void handleImportExcel(e.target.files?.[0])}
              />
            </label>
          </div>
        </section>

        {/* JPG Folder Export */}
        <section className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <div className="flex items-center gap-2 text-sky-700">
              <Archive className="h-5 w-5" />
              <h2 className="text-base font-extrabold text-slate-900">
                2. Carpeta de Fotos .JPG (≤ 100 KB)
              </h2>
            </div>
            <p className="mt-1.5 text-xs text-slate-600">
              Todas las imágenes de producto con nomenclatura{' '}
              <code className="font-mono font-bold">&lt;ESTILO&gt;-&lt;COLOR&gt;.jpg</code>{' '}
              comprimidas estrictamente a ≤ 100 KB ({photos.length} archivos en sesión
              {over100KbCount === 0 ? ' · 100% cumplen ≤ 100 KB' : ` · ${over100KbCount} > 100 KB`}).
            </p>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || photos.length === 0}
              onClick={() => void handleDownloadZip()}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-slate-800 disabled:opacity-50"
            >
              <Archive className="h-4 w-4 text-sky-400" />
              Descargar Carpeta (.ZIP)
            </button>

            {supportsDirectoryPicker() && (
              <button
                type="button"
                disabled={busy || photos.length === 0}
                onClick={() => void handleDirectFolderWrite()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-3 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                title="Guardar archivos .jpg directamente en una carpeta de tu PC"
              >
                <FolderOutput className="h-4 w-4 text-sky-600" />
                Guardar en Carpeta
              </button>
            )}
          </div>
        </section>
      </div>

      {/* Preview of Sheet 2: Resumen Inventario */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="text-sm font-extrabold text-slate-900 uppercase">
          Vista Previa: Hoja &ldquo;Resumen Inventario&rdquo;
        </h3>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div>
            <h4 className="mb-1.5 text-xs font-bold text-slate-600 uppercase">Por Sublínea</h4>
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-2.5 py-2">Sublínea</th>
                    <th className="px-2.5 py-2 text-right">Estilos</th>
                    <th className="px-2.5 py-2 text-right">Piezas</th>
                    <th className="px-2.5 py-2 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.sublineas.map(([name, agg]) => (
                    <tr key={name}>
                      <td className="px-2.5 py-1.5 font-bold">{name}</td>
                      <td className="px-2.5 py-1.5 text-right">{agg.styles}</td>
                      <td className="px-2.5 py-1.5 text-right">{agg.pieces}</td>
                      <td className="px-2.5 py-1.5 text-right">
                        ${agg.value.toLocaleString('es-MX')}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-extrabold">
                    <td className="px-2.5 py-2">TOTAL</td>
                    <td className="px-2.5 py-2 text-right">{consolidatedRows.length}</td>
                    <td className="px-2.5 py-2 text-right">{summary.totalPieces}</td>
                    <td className="px-2.5 py-2 text-right">
                      ${summary.totalValue.toLocaleString('es-MX')}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h4 className="mb-1.5 text-xs font-bold text-slate-600 uppercase">Por Marca</h4>
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-2.5 py-2">Marca</th>
                    <th className="px-2.5 py-2 text-right">Estilos</th>
                    <th className="px-2.5 py-2 text-right">Piezas</th>
                    <th className="px-2.5 py-2 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.marcas.map(([name, agg]) => (
                    <tr key={name}>
                      <td className="px-2.5 py-1.5 font-bold">{name}</td>
                      <td className="px-2.5 py-1.5 text-right">{agg.styles}</td>
                      <td className="px-2.5 py-1.5 text-right">{agg.pieces}</td>
                      <td className="px-2.5 py-1.5 text-right">
                        ${agg.value.toLocaleString('es-MX')}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-extrabold">
                    <td className="px-2.5 py-2">TOTAL</td>
                    <td className="px-2.5 py-2 text-right">{consolidatedRows.length}</td>
                    <td className="px-2.5 py-2 text-right">{summary.totalPieces}</td>
                    <td className="px-2.5 py-2 text-right">
                      ${summary.totalValue.toLocaleString('es-MX')}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* Photo Manifest List */}
      {photos.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-xs font-extrabold text-slate-700 uppercase">
            Archivos .JPG en Sesión ({photos.length})
          </h3>
          <div className="mt-2 grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
            {photos.map((p) => (
              <div
                key={p.photoKey}
                className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs"
              >
                <span className="truncate font-mono font-semibold text-slate-800">
                  {p.photoKey}
                </span>
                <span className="ml-2 shrink-0 font-bold text-emerald-700">
                  {(p.sizeBytes / 1024).toFixed(1)} KB
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Clear Session */}
      <section className="rounded-2xl border border-rose-200 bg-rose-50/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-rose-900">Reiniciar Sesión Local</h3>
            <p className="text-xs text-rose-700">
              Borra las capturas y fotos temporales de este dispositivo después de descargar tu
              Excel y tu carpeta de fotos.
            </p>
          </div>
          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Limpiar Sesión
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  await onClearSession();
                  setConfirmClear(false);
                  setMessage({ type: 'ok', text: 'Sesión local reiniciada.' });
                }}
                className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-700"
              >
                Confirmar Borrado
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded-xl bg-white px-3 py-2 text-xs font-bold text-slate-700"
              >
                Cancelar
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
