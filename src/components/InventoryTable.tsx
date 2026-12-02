import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ImageOff,
  Search,
  Trash2,
} from 'lucide-react';
import { SIZE_COLUMNS, type CapturedPiece, type ConsolidatedInventoryRow, type LineaRule, type ProductPhotoRecord } from '../types/inventory';
import { compressImageToJpgUnder100KB } from '../services/imageCompressor';
import { buildPhotoFilename } from '../engine/tagParser';

interface InventoryTableProps {
  pieces: CapturedPiece[];
  consolidatedRows: ConsolidatedInventoryRow[];
  photosByKey: Map<string, ProductPhotoRecord>;
  lineaRules: LineaRule[];
  onDeletePiece: (id: string) => Promise<void>;
  onUpdatePiece: (piece: CapturedPiece) => Promise<void>;
  onSavePhoto: (photo: ProductPhotoRecord) => Promise<void>;
}

export function InventoryTable({
  pieces,
  consolidatedRows,
  photosByKey,
  lineaRules,
  onDeletePiece,
  onUpdatePiece,
  onSavePhoto,
}: InventoryTableProps) {
  const [viewMode, setViewMode] = useState<'consolidated' | 'pieces'>('consolidated');
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'review' | 'no-photo'>('all');

  const kpis = useMemo(() => {
    const totalPieces = consolidatedRows.reduce((acc, r) => acc + r.totalExistencia, 0);
    const totalValue = consolidatedRows.reduce(
      (acc, r) => acc + r.precioVenta * r.totalExistencia,
      0,
    );
    const reviewCount = consolidatedRows.filter((r) => r.needsReview).length;
    const missingPhotos = consolidatedRows.filter((r) => !photosByKey.has(r.photoKey)).length;
    return {
      stylesCount: consolidatedRows.length,
      totalPieces,
      totalValue,
      reviewCount,
      missingPhotos,
    };
  }, [consolidatedRows, photosByKey]);

  const filteredConsolidated = useMemo(() => {
    const q = search.trim().toUpperCase();
    return consolidatedRows.filter((r) => {
      if (filterMode === 'review' && !r.needsReview) return false;
      if (filterMode === 'no-photo' && photosByKey.has(r.photoKey)) return false;
      if (!q) return true;
      return (
        r.estilo.includes(q) ||
        r.color.includes(q) ||
        r.marca.includes(q) ||
        r.sublinea.includes(q) ||
        r.linea.toUpperCase().includes(q)
      );
    });
  }, [consolidatedRows, filterMode, photosByKey, search]);

  const filteredPieces = useMemo(() => {
    const q = search.trim().toUpperCase();
    return pieces.filter((p) => {
      if (filterMode === 'review' && !p.needsReview) return false;
      if (filterMode === 'no-photo' && photosByKey.has(p.photoKey)) return false;
      if (!q) return true;
      return (
        p.estilo.includes(q) ||
        p.color.includes(q) ||
        p.marca.includes(q) ||
        p.sublinea.includes(q) ||
        p.linea.toUpperCase().includes(q)
      );
    });
  }, [pieces, filterMode, photosByKey, search]);

  async function handleQuickPhotoUpload(estilo: string, color: string, file: File | undefined) {
    if (!file) return;
    const compressed = await compressImageToJpgUnder100KB(file);
    const photoKey = buildPhotoFilename(estilo, color);
    await onSavePhoto({
      photoKey,
      estilo,
      color,
      blob: compressed.blob,
      sizeBytes: compressed.sizeBytes,
      width: compressed.width,
      height: compressed.height,
      createdAt: Date.now(),
    });
  }

  async function handleConfirmRowLinea(row: ConsolidatedInventoryRow, newRuleId: string) {
    const rule = lineaRules.find((r) => r.id === newRuleId);
    if (!rule) return;
    const matchingPieces = pieces.filter(
      (p) =>
        p.estilo === row.estilo &&
        p.color === row.color &&
        p.linea === row.linea &&
        p.corridaTallas === row.corridaTallas &&
        p.precioVenta === row.precioVenta,
    );
    for (const p of matchingPieces) {
      const cleanedObs = p.observaciones
        .split('|')
        .map((t) => t.trim())
        .filter((t) => t && t.toUpperCase() !== 'REVISAR LINEA')
        .join(' | ');
      await onUpdatePiece({
        ...p,
        linea: rule.linea,
        corridaTallas: rule.corridaText,
        needsReview: false,
        reviewReason: undefined,
        observaciones: cleanedObs,
        updatedAt: Date.now(),
      });
    }
  }

  return (
    <div className="space-y-4 pb-20">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">
            Estilos Consolidados
          </div>
          <div className="mt-0.5 text-2xl font-extrabold text-slate-900">{kpis.stylesCount}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Total Piezas</div>
          <div className="mt-0.5 text-2xl font-extrabold text-sky-700">{kpis.totalPieces}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Valor Venta</div>
          <div className="mt-0.5 text-2xl font-extrabold text-emerald-700">
            ${kpis.totalValue.toLocaleString('es-MX')}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">
            Alertas / Sin Foto
          </div>
          <div className="mt-0.5 flex items-baseline gap-2 text-lg font-extrabold">
            <span className={kpis.reviewCount > 0 ? 'text-amber-600' : 'text-slate-400'}>
              {kpis.reviewCount} rev
            </span>
            <span className="text-slate-300">·</span>
            <span className={kpis.missingPhotos > 0 ? 'text-rose-600' : 'text-emerald-600'}>
              {kpis.missingPhotos} s/foto
            </span>
          </div>
        </div>
      </div>

      {/* Filters & View Toggle */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar estilo, color, marca, sublínea o línea..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm focus:border-sky-500 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${
              filterMode === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            Todos
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('review')}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${
              filterMode === 'review' ? 'bg-amber-500 text-white' : 'bg-amber-50 text-amber-800'
            }`}
          >
            Revisión ({kpis.reviewCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('no-photo')}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${
              filterMode === 'no-photo' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700'
            }`}
          >
            Sin Foto ({kpis.missingPhotos})
          </button>

          <div className="ml-auto flex rounded-lg border border-slate-200 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('consolidated')}
              className={`rounded-md px-2.5 py-1 text-xs font-bold ${
                viewMode === 'consolidated' ? 'bg-sky-600 text-white' : 'text-slate-600'
              }`}
            >
              Consolidado ({filteredConsolidated.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('pieces')}
              className={`rounded-md px-2.5 py-1 text-xs font-bold ${
                viewMode === 'pieces' ? 'bg-sky-600 text-white' : 'text-slate-600'
              }`}
            >
              Historial ({filteredPieces.length})
            </button>
          </div>
        </div>
      </div>

      {/* Table / Cards */}
      {viewMode === 'consolidated' ? (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {filteredConsolidated.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No hay registros que coincidan con el filtro actual.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Estilo / Color</th>
                    <th className="px-3 py-2.5 font-semibold">Marca / Sublínea</th>
                    <th className="px-3 py-2.5 font-semibold">Precio</th>
                    <th className="px-3 py-2.5 font-semibold">Línea AIO &amp; Corrida</th>
                    <th className="px-3 py-2.5 font-semibold">Desglose de Tallas</th>
                    <th className="px-3 py-2.5 text-center font-semibold">Total</th>
                    <th className="px-3 py-2.5 text-center font-semibold">Foto .JPG</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredConsolidated.map((row) => {
                    const photo = photosByKey.get(row.photoKey);
                    const activeSizes = SIZE_COLUMNS.filter((sc) => row.sizes[sc] > 0);
                    const currentRuleId =
                      lineaRules.find(
                        (r) => r.linea === row.linea && r.corridaText === row.corridaTallas,
                      )?.id ?? '';

                    return (
                      <tr
                        key={row.consolidationKey}
                        className={row.needsReview ? 'bg-amber-50/50' : 'hover:bg-slate-50'}
                      >
                        <td className="px-3 py-2.5">
                          <div className="font-extrabold text-slate-900">{row.estilo}</div>
                          <div className="font-semibold text-slate-600">{row.color}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-slate-800">{row.marca || '—'}</div>
                          <div className="text-slate-500">
                            {row.sublinea} · {row.clasificacion}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-bold text-slate-900">
                          ${row.precioVenta.toLocaleString('es-MX')}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            {row.needsReview ? (
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            )}
                            <span className="font-bold text-slate-800">{row.linea}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {row.corridaTallas}
                          </div>
                          {row.needsReview && (
                            <select
                              value={currentRuleId}
                              onChange={(e) => void handleConfirmRowLinea(row, e.target.value)}
                              className="mt-1 rounded-md border border-amber-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-amber-900"
                            >
                              {lineaRules.map((r) => (
                                <option key={r.id} value={r.id}>
                                  Confirmar: {r.linea} ({r.corridaText})
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {activeSizes.map((sc) => (
                              <span
                                key={sc}
                                className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-800"
                              >
                                {sc}: <span className="text-sky-700">{row.sizes[sc]}</span>
                              </span>
                            ))}
                          </div>
                          {row.observaciones && (
                            <div className="mt-1 text-[10px] text-slate-500">
                              {row.observaciones}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span className="inline-flex min-w-[28px] items-center justify-center rounded-full bg-slate-900 px-2 py-0.5 font-bold text-white">
                            {row.totalExistencia}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          {photo ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                              ✓ {(photo.sizeBytes / 1024).toFixed(0)} KB
                            </span>
                          ) : (
                            <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-rose-100 px-2 py-1 text-[11px] font-bold text-rose-800 hover:bg-rose-200">
                              <Camera className="h-3 w-3" />
                              Subir
                              <input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                className="hidden"
                                onChange={(e) =>
                                  void handleQuickPhotoUpload(
                                    row.estilo,
                                    row.color,
                                    e.target.files?.[0],
                                  )
                                }
                              />
                            </label>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredPieces.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Sin capturas individuales en el historial.
            </div>
          ) : (
            filteredPieces.map((p) => {
              const hasPhoto = photosByKey.has(p.photoKey);
              return (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-slate-900">
                        {p.estilo} · {p.color}
                      </span>
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs font-bold text-sky-900">
                        Talla {p.rawSize} (col {p.mappedSizeColumn}) × {p.quantity}
                      </span>
                      <span className="text-xs font-bold text-emerald-700">${p.precioVenta}</span>
                      {!hasPhoto && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-rose-600">
                          <ImageOff className="h-3 w-3" />
                          Sin foto
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-slate-500">
                      {p.marca} · {p.sublinea} · {p.linea} ({p.corridaTallas})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDeletePiece(p.id)}
                    className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title="Eliminar registro"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
