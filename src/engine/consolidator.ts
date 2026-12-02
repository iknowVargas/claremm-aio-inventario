import {
  SIZE_COLUMNS,
  type CapturedPiece,
  type ConsolidatedInventoryRow,
  type SizeColumn,
} from '../types/inventory';
import { buildPhotoFilename, normalizeUpper } from './tagParser';

export function createEmptySizeMap(): Record<SizeColumn, number> {
  const map = {} as Record<SizeColumn, number>;
  for (const col of SIZE_COLUMNS) {
    map[col] = 0;
  }
  return map;
}

export function buildConsolidationKey(piece: Pick<
  CapturedPiece,
  'estilo' | 'color' | 'linea' | 'corridaTallas' | 'precioVenta'
>): string {
  return [
    normalizeUpper(piece.estilo),
    normalizeUpper(piece.color),
    normalizeUpper(piece.linea),
    piece.corridaTallas.trim(),
    String(Math.round(piece.precioVenta || 0)),
  ].join('||');
}

function mergeObservaciones(pieces: CapturedPiece[], needsReview: boolean): string {
  const parts: string[] = [];
  const seen = new Set<string>();

  for (const p of pieces) {
    const tokens = p.observaciones
      .split('|')
      .map((t) => t.trim())
      .filter(Boolean);
    for (const tok of tokens) {
      const upper = tok.toUpperCase();
      if (!seen.has(upper)) {
        seen.add(upper);
        parts.push(tok);
      }
    }
  }

  if (needsReview && !seen.has('REVISAR LINEA')) {
    parts.push('REVISAR LINEA');
  }

  if (pieces.length > 1) {
    parts.push(`Consolidado ${pieces.length} renglones`);
  }

  return parts.join(' | ');
}

export function consolidatePieces(pieces: CapturedPiece[]): ConsolidatedInventoryRow[] {
  const groups = new Map<string, CapturedPiece[]>();

  for (const piece of pieces) {
    const key = buildConsolidationKey(piece);
    const list = groups.get(key);
    if (list) {
      list.push(piece);
    } else {
      groups.set(key, [piece]);
    }
  }

  const rows: ConsolidatedInventoryRow[] = [];

  for (const [key, group] of groups.entries()) {
    const base = group[0];
    const sizes = createEmptySizeMap();
    let totalExistencia = 0;
    let anyNeedsReview = false;

    for (const item of group) {
      const col = SIZE_COLUMNS.includes(item.mappedSizeColumn) ? item.mappedSizeColumn : '1.0';
      const qty = Math.max(0, Math.round(Number(item.quantity) || 0));
      sizes[col] += qty;
      totalExistencia += qty;
      if (item.needsReview) anyNeedsReview = true;
    }

    const estilo = normalizeUpper(base.estilo);
    const color = normalizeUpper(base.color);

    rows.push({
      consolidationKey: key,
      estilo,
      color,
      precioVenta: Math.round(Number(base.precioVenta) || 0),
      marca: normalizeUpper(base.marca),
      proveedor: normalizeUpper(base.proveedor || base.marca),
      temporada: normalizeUpper(base.temporada),
      sublinea: normalizeUpper(base.sublinea),
      departamento: normalizeUpper(base.departamento),
      clasificacion: normalizeUpper(base.clasificacion),
      linea: base.linea.trim(), // Preserve exact AIO spelling!
      corridaTallas: base.corridaTallas.trim(),
      materialAcabado: normalizeUpper(base.materialAcabado),
      suela: normalizeUpper(base.suela),
      plantillas: normalizeUpper(base.plantillas),
      tacon: normalizeUpper(base.tacon),
      forro: normalizeUpper(base.forro),
      catalogo: normalizeUpper(base.catalogo),
      status: normalizeUpper(base.status || 'ACTIVO'),
      observaciones: mergeObservaciones(group, anyNeedsReview),
      costo: Number(base.costo) || 0,
      sizes,
      totalExistencia,
      sourceCount: group.length,
      needsReview: anyNeedsReview,
      photoKey: base.photoKey || buildPhotoFilename(estilo, color),
    });
  }

  return rows;
}
