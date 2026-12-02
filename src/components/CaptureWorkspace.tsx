import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FileSpreadsheet,
  Image as ImageIcon,
  Layers,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ScanBarcode,
  Sparkles,
  Zap,
} from 'lucide-react';
import { KNOWN_COLORS } from '../data/aioCatalog';
import { buildConsolidationKey } from '../engine/consolidator';
import { matchLineaAndCorrida } from '../engine/lineaMatcher';
import { buildPhotoFilename, normalizeUpper, parseTagText } from '../engine/tagParser';
import { compressImageToJpgUnder100KB } from '../services/imageCompressor';
import {
  detectBarcodeFromImage,
  extractTagStructuredLocal,
  type TagExtractionOutcome,
} from '../services/scannerService';
import {
  getSessionBarcodeTemplate,
  setSessionBarcodeTemplate,
} from '../services/storageService';
import type {
  AppSettings,
  CapturedPiece,
  LetterSizeEquivalence,
  LineaRule,
  ProductPhotoRecord,
} from '../types/inventory';
import { BarcodeModal } from './BarcodeModal';

interface CaptureWorkspaceProps {
  settings: AppSettings;
  lineaRules: LineaRule[];
  letterEquivalences: LetterSizeEquivalence[];
  photosByKey: Map<string, ProductPhotoRecord>;
  recentPieces: CapturedPiece[];
  onSavePiece: (piece: CapturedPiece) => Promise<void>;
  onSavePhoto: (photo: ProductPhotoRecord) => Promise<void>;
}

const CLASIFICACION_OPTIONS = ['DAMA', 'CABALLERO', 'NIÑAS', 'NIÑOS', 'ACCESORIOS'];
const QUICK_SUBLINEAS = [
  'BLUSA',
  'PANTALON',
  'VESTIDO',
  'FALDA',
  'CAMISA',
  'PLAYERA',
  'SACO',
  'CHAMARRA',
  'CINTURON',
  'BOLSA',
  'MOCHILA',
];
const QUICK_SIZES = [
  'CH',
  'M',
  'G',
  'EG',
  'U',
  '2',
  '4',
  '6',
  '8',
  '10',
  '12',
  '14',
  '16',
  '28',
  '30',
  '32',
  '34',
  '36',
  '38',
  '40',
  '42',
  '44',
  '48',
];

export function CaptureWorkspace({
  settings,
  lineaRules,
  letterEquivalences,
  photosByKey,
  recentPieces,
  onSavePiece,
  onSavePhoto,
}: CaptureWorkspaceProps) {
  // Ephemeral session barcode (never persisted in catalog/Excel)
  const [sessionBarcode, setSessionBarcode] = useState('');
  const [barcodeModalOpen, setBarcodeModalOpen] = useState(false);

  // Core form fields
  const [estilo, setEstilo] = useState('');
  const [color, setColor] = useState('');
  const [precioVenta, setPrecioVenta] = useState('');
  const [marca, setMarca] = useState('');
  const [materialAcabado, setMaterialAcabado] = useState('');
  const [sublinea, setSublinea] = useState('');
  const [clasificacion, setClasificacion] = useState('DAMA');
  const [rawSize, setRawSize] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [notaManual, setNotaManual] = useState('');

  // Linea override (when user taps a specific candidate or selects manually)
  const [confirmedRuleId, setConfirmedRuleId] = useState<string | null>(null);
  const [burstMode, setBurstMode] = useState(true);

  // OCR state
  const [ocrProgress, setOcrProgress] = useState<{ active: boolean; pct: number; msg: string }>({
    active: false,
    pct: 0,
    msg: '',
  });
  const [rawOcrText, setRawOcrText] = useState('');
  const [showRawOcr, setShowRawOcr] = useState(false);
  const [lastExtraction, setLastExtraction] = useState<TagExtractionOutcome | null>(null);
  const [showAllExcelCols, setShowAllExcelCols] = useState(true);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Photo state
  const [compressingPhoto, setCompressingPhoto] = useState(false);

  const tagInputRef = useRef<HTMLInputElement | null>(null);
  const productPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const sizeInputRef = useRef<HTMLInputElement | null>(null);

  const computedPhotoKey = useMemo(() => {
    if (!estilo.trim() || !color.trim()) return '';
    return buildPhotoFilename(estilo, color);
  }, [estilo, color]);

  const existingPhoto = useMemo(() => {
    if (!computedPhotoKey) return undefined;
    return photosByKey.get(computedPhotoKey);
  }, [computedPhotoKey, photosByKey]);

  const photoPreviewUrl = useMemo(() => {
    if (!existingPhoto) return null;
    return URL.createObjectURL(existingPhoto.blob);
  }, [existingPhoto]);

  useEffect(() => {
    if (!photoPreviewUrl) return;
    return () => URL.revokeObjectURL(photoPreviewUrl);
  }, [photoPreviewUrl]);

  // Real-time strict AIO Linea & Corrida matching
  const matchResult = useMemo(() => {
    return matchLineaAndCorrida(
      {
        rawSize,
        sublinea,
        clasificacion,
        departamento: settings.departamentoDefault,
        marca,
        materialAcabado,
      },
      lineaRules,
      letterEquivalences,
    );
  }, [rawSize, sublinea, clasificacion, settings.departamentoDefault, marca, materialAcabado, lineaRules, letterEquivalences]);

  const selectedCandidate = useMemo(() => {
    if (confirmedRuleId) {
      const exact = matchResult.candidates.find((c) => c.rule.id === confirmedRuleId);
      if (exact) return exact;
      const customRule = lineaRules.find((r) => r.id === confirmedRuleId);
      if (customRule) {
        const fallbackCol = matchResult.best?.mappedSizeColumn ?? '1.0';
        return {
          rule: customRule,
          score: 100,
          reasons: ['Selección manual del operador'],
          mappedSizeColumn: fallbackCol,
          sizeNote: matchResult.best?.sizeNote,
        };
      }
    }
    return matchResult.best;
  }, [confirmedRuleId, matchResult, lineaRules]);

  const effectiveNeedsReview = useMemo(() => {
    if (confirmedRuleId) return false;
    return matchResult.needsReview;
  }, [confirmedRuleId, matchResult.needsReview]);

  // Live pre-save Excel row preview & consolidation check
  const pendingExcelPreview = useMemo(() => {
    const cleanEstilo = normalizeUpper(estilo);
    const cleanColor = normalizeUpper(color);
    const cleanPrice = Math.round(Number(precioVenta) || 0);
    const cleanMarca = normalizeUpper(marca);
    const cleanAcabado = normalizeUpper(materialAcabado || 'TEXTIL');
    const rule = selectedCandidate?.rule ?? null;
    const cleanSublinea = normalizeUpper(sublinea || rule?.sublineaHints[0] || 'PRENDA');
    const cleanClasif = normalizeUpper(clasificacion || rule?.clasificacionDefault || 'DAMA');
    const cleanDepto = normalizeUpper(
      settings.departamentoDefault || rule?.departamentoDefault || 'CALZADO',
    );
    const linea = rule?.linea ?? '';
    const corridaTallas = rule?.corridaText ?? '';
    const mappedSizeColumn = selectedCandidate?.mappedSizeColumn ?? '1.0';
    const qty = Math.max(1, Math.round(quantity));

    const obsParts: string[] = [];
    if (settings.observacionesDatePrefix.trim()) {
      obsParts.push(settings.observacionesDatePrefix.trim());
    }
    if (notaManual.trim()) {
      obsParts.push(normalizeUpper(notaManual));
    }
    if (selectedCandidate?.sizeNote) {
      obsParts.push(selectedCandidate.sizeNote);
    }
    if (effectiveNeedsReview) {
      obsParts.push('REVISAR LINEA');
    }

    const photoKey = cleanEstilo && cleanColor ? buildPhotoFilename(cleanEstilo, cleanColor) : '';
    const canComputeConsolidation = Boolean(cleanEstilo && cleanColor && linea);
    let existingRowPieces = 0;
    let existingSameSizePieces = 0;
    let existingRowCount = 0;

    if (canComputeConsolidation) {
      const targetKey = buildConsolidationKey({
        estilo: cleanEstilo,
        color: cleanColor,
        linea,
        corridaTallas,
        precioVenta: cleanPrice,
      });
      for (const p of recentPieces) {
        if (buildConsolidationKey(p) === targetKey) {
          existingRowCount += 1;
          existingRowPieces += p.quantity;
          if (p.mappedSizeColumn === mappedSizeColumn) {
            existingSameSizePieces += p.quantity;
          }
        }
      }
    }

    return {
      isReadyToSave: Boolean(cleanEstilo && cleanColor && rule),
      estilo: cleanEstilo,
      color: cleanColor,
      precioVenta: cleanPrice,
      marca: cleanMarca,
      proveedor: cleanMarca,
      temporada: normalizeUpper(settings.temporadaDefault),
      sublinea: cleanSublinea,
      departamento: cleanDepto,
      clasificacion: cleanClasif,
      linea,
      corridaTallas,
      materialAcabado: cleanAcabado,
      catalogo: normalizeUpper(settings.catalogoDefault),
      status: normalizeUpper(settings.statusDefault),
      observaciones: obsParts.join(' | '),
      costo: 0,
      rawSize: normalizeUpper(rawSize || '1.0'),
      mappedSizeColumn,
      quantity: qty,
      photoKey,
      existingRowCount,
      existingRowPieces,
      existingSameSizePieces,
      projectedRowTotal: existingRowPieces + qty,
      projectedSizeTotal: existingSameSizePieces + qty,
    };
  }, [
    estilo,
    color,
    precioVenta,
    marca,
    materialAcabado,
    sublinea,
    clasificacion,
    notaManual,
    rawSize,
    quantity,
    selectedCandidate,
    effectiveNeedsReview,
    settings,
    recentPieces,
  ]);

  // Recent distinct styles for 1-tap recall
  const recentStyles = useMemo(() => {
    const seen = new Set<string>();
    const out: CapturedPiece[] = [];
    for (const p of recentPieces) {
      const k = `${p.estilo}::${p.color}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push(p);
      }
      if (out.length >= 6) break;
    }
    return out;
  }, [recentPieces]);

  function applySessionBarcode(code: string) {
    const clean = code.trim();
    setSessionBarcode(clean);
    if (!clean) return;

    const cached = getSessionBarcodeTemplate(clean);
    if (cached) {
      setEstilo(cached.estilo);
      setColor(cached.color);
      setPrecioVenta(cached.precioVenta ? String(cached.precioVenta) : '');
      setMarca(cached.marca);
      setMaterialAcabado(cached.materialAcabado);
      setSublinea(cached.sublinea);
      setClasificacion(cached.clasificacion || 'DAMA');
      if (cached.rawSize) setRawSize(cached.rawSize);
      if (cached.observaciones) setNotaManual(cached.observaciones);
      const rule = lineaRules.find(
        (r) => r.linea === cached.linea && r.corridaText === cached.corridaTallas,
      );
      setConfirmedRuleId(rule?.id ?? null);
      setStatusBanner({
        type: 'success',
        text: `Autocompletado por código de sesión (${cached.estilo} · ${cached.color}). Confirma talla y guarda.`,
      });
      sizeInputRef.current?.focus();
    } else {
      setStatusBanner({
        type: 'info',
        text: `Código leído en sesión. Captura la etiqueta o llena los datos para recordarlo en piezas repetidas.`,
      });
    }
  }

  async function handleTagPhotoSelected(file: File | undefined) {
    if (!file) return;
    setOcrProgress({ active: true, pct: 5, msg: 'Analizando etiqueta...' });
    setStatusBanner(null);

    try {
      // 1. Check if tag photo contains a barcode for instant session cache hit
      const barcode = await detectBarcodeFromImage(file);
      if (barcode) {
        setSessionBarcode(barcode);
        const cached = getSessionBarcodeTemplate(barcode);
        if (cached) {
          applySessionBarcode(barcode);
          setOcrProgress({ active: false, pct: 100, msg: '' });
          return;
        }
      }

      // 2. Run dual-pass local OCR + fuzzy parser (no paid APIs, no quotas)
      const outcome = await extractTagStructuredLocal(file, settings, (pct, msg) => {
        setOcrProgress({ active: true, pct, msg });
      });
      const { parsed } = outcome;
      setLastExtraction(outcome);
      setRawOcrText(parsed.rawText);

      if (parsed.estilo) setEstilo(parsed.estilo);
      if (parsed.color) setColor(parsed.color);
      if (parsed.materialAcabado) setMaterialAcabado(parsed.materialAcabado);
      if (parsed.marca) setMarca(parsed.marca);
      if (parsed.rawSize) setRawSize(parsed.rawSize);
      if (parsed.precioVenta !== null) setPrecioVenta(String(parsed.precioVenta));
      if (parsed.observaciones) setNotaManual(parsed.observaciones);
      if (parsed.sublineaHint) setSublinea(parsed.sublineaHint);
      if (parsed.clasificacionHint) setClasificacion(parsed.clasificacionHint);
      setConfirmedRuleId(null);

      const passLabel = outcome.usedLanEndpoint
        ? 'OCR LAN'
        : outcome.passesUsed === 2
          ? 'OCR dual (2 pasadas)'
          : 'OCR local (1 pasada)';

      setStatusBanner({
        type: parsed.confidenceNotes.length === 0 ? 'success' : 'warning',
        text:
          parsed.confidenceNotes.length === 0
            ? `${passLabel}: ${parsed.estilo} ${parsed.color} · Talla ${parsed.rawSize} · $${parsed.precioVenta}. Revisa la Vista Previa Excel antes de guardar.`
            : `${passLabel} parcial: ${parsed.confidenceNotes.join(' · ')}. Revisa los campos y la Vista Previa Excel.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text:
          err instanceof Error
            ? `Error en lectura local: ${err.message}`
            : 'No se pudo procesar la foto de etiqueta.',
      });
    } finally {
      setOcrProgress({ active: false, pct: 0, msg: '' });
      if (tagInputRef.current) tagInputRef.current.value = '';
    }
  }

  function handleReparseRawText() {
    if (!rawOcrText.trim()) return;
    const parsed = parseTagText(rawOcrText, settings);
    setLastExtraction({ parsed, passesUsed: 1, usedLanEndpoint: false });
    if (parsed.estilo) setEstilo(parsed.estilo);
    if (parsed.color) setColor(parsed.color);
    if (parsed.materialAcabado) setMaterialAcabado(parsed.materialAcabado);
    if (parsed.marca) setMarca(parsed.marca);
    if (parsed.rawSize) setRawSize(parsed.rawSize);
    if (parsed.precioVenta !== null) setPrecioVenta(String(parsed.precioVenta));
    if (parsed.observaciones) setNotaManual(parsed.observaciones);
    if (parsed.sublineaHint) setSublinea(parsed.sublineaHint);
    if (parsed.clasificacionHint) setClasificacion(parsed.clasificacionHint);
    setConfirmedRuleId(null);
  }

  async function handleProductPhotoSelected(file: File | undefined) {
    if (!file) return;
    if (!estilo.trim() || !color.trim()) {
      setStatusBanner({
        type: 'warning',
        text: 'Captura primero Estilo y Color para nombrar la foto como <ESTILO>-<COLOR>.jpg.',
      });
      if (productPhotoInputRef.current) productPhotoInputRef.current.value = '';
      return;
    }

    setCompressingPhoto(true);
    try {
      const compressed = await compressImageToJpgUnder100KB(file);
      const photoKey = buildPhotoFilename(estilo, color);
      await onSavePhoto({
        photoKey,
        estilo: normalizeUpper(estilo),
        color: normalizeUpper(color),
        blob: compressed.blob,
        sizeBytes: compressed.sizeBytes,
        width: compressed.width,
        height: compressed.height,
        createdAt: Date.now(),
      });
      setStatusBanner({
        type: 'success',
        text: `Foto guardada: ${photoKey} (${(compressed.sizeBytes / 1024).toFixed(1)} KB · ${compressed.width}×${compressed.height}px)`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text:
          err instanceof Error
            ? `Error al comprimir foto: ${err.message}`
            : 'Error al comprimir la foto.',
      });
    } finally {
      setCompressingPhoto(false);
      if (productPhotoInputRef.current) productPhotoInputRef.current.value = '';
    }
  }

  function recallPieceTemplate(p: CapturedPiece) {
    setEstilo(p.estilo);
    setColor(p.color);
    setPrecioVenta(p.precioVenta ? String(p.precioVenta) : '');
    setMarca(p.marca);
    setMaterialAcabado(p.materialAcabado);
    setSublinea(p.sublinea);
    setClasificacion(p.clasificacion || 'DAMA');
    const rule = lineaRules.find(
      (r) => r.linea === p.linea && r.corridaText === p.corridaTallas,
    );
    setConfirmedRuleId(rule?.id ?? null);
    setRawSize('');
    setQuantity(1);
    setStatusBanner({
      type: 'info',
      text: `Plantilla cargada: ${p.estilo} ${p.color}. Captura solo la talla.`,
    });
    sizeInputRef.current?.focus();
  }

  function resetForm(keepStyleAndColor: boolean) {
    if (!keepStyleAndColor) {
      setSessionBarcode('');
      setEstilo('');
      setColor('');
      setPrecioVenta('');
      setMarca('');
      setMaterialAcabado('');
      setSublinea('');
      setNotaManual('');
      setConfirmedRuleId(null);
      setRawOcrText('');
      setLastExtraction(null);
    }
    setRawSize('');
    setQuantity(1);
  }

  async function handleSaveCurrentPiece() {
    const cleanEstilo = normalizeUpper(estilo);
    const cleanColor = normalizeUpper(color);
    const cleanPrice = Math.round(Number(precioVenta) || 0);

    if (!cleanEstilo || !cleanColor) {
      setStatusBanner({
        type: 'warning',
        text: 'Estilo y Color son obligatorios para generar la fila y el nombre <ESTILO>-<COLOR>.jpg.',
      });
      return;
    }

    if (!selectedCandidate) {
      setStatusBanner({
        type: 'warning',
        text: 'Selecciona una Línea y Corrida de tallas válida.',
      });
      return;
    }

    const cleanMarca = normalizeUpper(marca);
    const cleanSublinea = normalizeUpper(sublinea || selectedCandidate.rule.sublineaHints[0] || 'PRENDA');
    const cleanAcabado = normalizeUpper(materialAcabado || 'TEXTIL');
    const cleanClasif = normalizeUpper(clasificacion || selectedCandidate.rule.clasificacionDefault);
    const cleanDepto = normalizeUpper(settings.departamentoDefault || selectedCandidate.rule.departamentoDefault);

    // Build Observaciones combining date prefix, handwritten note, size fallback note, and ambiguity flag
    const obsParts: string[] = [];
    if (settings.observacionesDatePrefix.trim()) {
      obsParts.push(settings.observacionesDatePrefix.trim());
    }
    if (notaManual.trim()) {
      obsParts.push(normalizeUpper(notaManual));
    }
    if (selectedCandidate.sizeNote) {
      obsParts.push(selectedCandidate.sizeNote);
    }
    if (effectiveNeedsReview) {
      obsParts.push('REVISAR LINEA');
    }

    const photoKey = buildPhotoFilename(cleanEstilo, cleanColor);
    const now = Date.now();

    const piece: CapturedPiece = {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: now,
      updatedAt: now,
      estilo: cleanEstilo,
      color: cleanColor,
      precioVenta: cleanPrice,
      marca: cleanMarca,
      proveedor: cleanMarca,
      temporada: normalizeUpper(settings.temporadaDefault),
      sublinea: cleanSublinea,
      departamento: cleanDepto,
      clasificacion: cleanClasif,
      linea: selectedCandidate.rule.linea, // EXACT AIO spelling!
      corridaTallas: selectedCandidate.rule.corridaText,
      materialAcabado: cleanAcabado,
      suela: '',
      plantillas: '',
      tacon: '',
      forro: '',
      catalogo: normalizeUpper(settings.catalogoDefault),
      status: normalizeUpper(settings.statusDefault),
      observaciones: obsParts.join(' | '),
      costo: 0,
      rawSize: normalizeUpper(rawSize || '1.0'),
      mappedSizeColumn: selectedCandidate.mappedSizeColumn,
      quantity: Math.max(1, Math.round(quantity)),
      needsReview: effectiveNeedsReview,
      reviewReason: effectiveNeedsReview ? matchResult.reviewReason : undefined,
      photoKey,
    };

    await onSavePiece(piece);

    // Remember barcode in ephemeral session cache ONLY (never persisted to Excel/catalog)
    if (sessionBarcode.trim()) {
      setSessionBarcodeTemplate(sessionBarcode, {
        estilo: cleanEstilo,
        color: cleanColor,
        precioVenta: cleanPrice,
        marca: cleanMarca,
        proveedor: cleanMarca,
        sublinea: cleanSublinea,
        departamento: cleanDepto,
        clasificacion: cleanClasif,
        linea: selectedCandidate.rule.linea,
        corridaTallas: selectedCandidate.rule.corridaText,
        materialAcabado: cleanAcabado,
        rawSize: normalizeUpper(rawSize),
        observaciones: normalizeUpper(notaManual),
      });
    }

    const hasPhoto = photosByKey.has(photoKey);
    setStatusBanner({
      type: effectiveNeedsReview ? 'warning' : 'success',
      text: `Guardado: ${cleanEstilo} ${cleanColor} · Talla ${piece.rawSize} (x${piece.quantity}) -> ${piece.linea}${
        hasPhoto ? '' : ' · (Falta foto .jpg)'
      }`,
    });

    resetForm(burstMode);
    if (burstMode) {
      sizeInputRef.current?.focus();
    }
  }

  return (
    <div className="space-y-4 pb-24">
      {/* Top Fast Scan Bar: Ephemeral Barcode + Tag Camera OCR */}
      <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2">
            <div className="relative flex-1">
              <ScanBarcode className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={sessionBarcode}
                onChange={(e) => setSessionBarcode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applySessionBarcode(sessionBarcode);
                  }
                }}
                placeholder="Escáner USB o código temporal (solo sesión)"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-3 pl-9 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setBarcodeModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-200 active:scale-[0.98]"
              title="Leer código de barras con cámara"
            >
              <ScanBarcode className="h-4 w-4 text-sky-600" />
              <span className="hidden sm:inline">Cámara</span>
            </button>
          </div>

          <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 active:scale-[0.98]">
            <Camera className="h-4 w-4 text-sky-400" />
            <span>Foto Etiqueta (OCR Local)</span>
            <input
              ref={tagInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => void handleTagPhotoSelected(e.target.files?.[0])}
            />
          </label>
        </div>

        {ocrProgress.active && (
          <div className="mt-3 rounded-xl bg-sky-50 p-2.5">
            <div className="flex items-center justify-between text-xs font-medium text-sky-900">
              <span>{ocrProgress.msg || 'Procesando OCR local...'}</span>
              <span>{ocrProgress.pct}%</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-sky-200">
              <div
                className="h-full rounded-full bg-sky-600 transition-all duration-200"
                style={{ width: `${ocrProgress.pct}%` }}
              />
            </div>
          </div>
        )}

        {lastExtraction && (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/80 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-700">
              <span>
                Diagnóstico de extracción (
                {lastExtraction.usedLanEndpoint
                  ? 'OCR Red Local'
                  : lastExtraction.passesUsed === 2
                    ? '2 pasadas: Auto-Contraste + Binarizado Otsu'
                    : '1 pasada: Auto-Contraste + Nitidez'}
                )
              </span>
              {lastExtraction.parsed.matchedTopLine && (
                <span className="truncate font-mono text-[10px] font-semibold text-slate-500">
                  Línea superior: &ldquo;{lastExtraction.parsed.matchedTopLine}&rdquo;
                </span>
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
              {(
                [
                  ['Estilo', lastExtraction.parsed.estilo, lastExtraction.parsed.fieldConfidence.estilo],
                  ['Color', lastExtraction.parsed.color, lastExtraction.parsed.fieldConfidence.color],
                  [
                    'Acabado',
                    lastExtraction.parsed.materialAcabado,
                    lastExtraction.parsed.fieldConfidence.materialAcabado,
                  ],
                  ['Marca', lastExtraction.parsed.marca, lastExtraction.parsed.fieldConfidence.marca],
                  ['Talla', lastExtraction.parsed.rawSize, lastExtraction.parsed.fieldConfidence.rawSize],
                  [
                    'Precio',
                    lastExtraction.parsed.precioVenta !== null
                      ? `$${lastExtraction.parsed.precioVenta}`
                      : '',
                    lastExtraction.parsed.fieldConfidence.precioVenta,
                  ],
                ] as const
              ).map(([label, val, conf]) => (
                <span
                  key={label}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-semibold ${
                    conf === 'high'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : conf === 'medium'
                        ? 'border-sky-200 bg-sky-50 text-sky-800'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  <span className="opacity-70">{label}:</span>
                  <span>{val || '—'}</span>
                </span>
              ))}
            </div>
          </div>
        )}

        {rawOcrText && (
          <div className="mt-2.5">
            <button
              type="button"
              onClick={() => setShowRawOcr((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              {showRawOcr ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              Texto OCR detectado (editable)
            </button>
            {showRawOcr && (
              <div className="mt-1.5 flex flex-col gap-1.5">
                <textarea
                  rows={3}
                  value={rawOcrText}
                  onChange={(e) => setRawOcrText(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-xs text-slate-800"
                />
                <button
                  type="button"
                  onClick={handleReparseRawText}
                  className="inline-flex w-fit items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                >
                  <RefreshCw className="h-3 w-3" />
                  Re-interpretar texto
                </button>
              </div>
            )}
          </div>
        )}

        {recentStyles.length > 0 && (
          <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-1">
            <span className="shrink-0 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
              Recientes:
            </span>
            {recentStyles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => recallPieceTemplate(p)}
                className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-sky-300 hover:bg-sky-50"
              >
                {p.estilo} · {p.color}
              </button>
            ))}
          </div>
        )}
      </section>

      {statusBanner && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-medium ${
            statusBanner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : statusBanner.type === 'warning'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : statusBanner.type === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : 'border-sky-200 bg-sky-50 text-sky-900'
          }`}
        >
          {statusBanner.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* Main Grid: Tag Fields + Strict AIO Matcher + Product Photo */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left: Core Garment Fields */}
        <section className="space-y-3.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold tracking-wide text-slate-800 uppercase">
              1. Datos de Etiqueta
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBurstMode((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                  burstMode
                    ? 'bg-sky-100 text-sky-800 ring-1 ring-sky-300'
                    : 'bg-slate-100 text-slate-600'
                }`}
                title="Mantiene Estilo, Color, Marca y Precio al guardar para capturar varias tallas en segundos"
              >
                <Zap className="h-3.5 w-3.5" />
                Modo Ráfaga {burstMode ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => resetForm(false)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Limpiar
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Estilo *</label>
              <input
                type="text"
                value={estilo}
                onChange={(e) => setEstilo(e.target.value.toUpperCase())}
                placeholder="Ej. LIBETY / 221750"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold uppercase focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Color *</label>
              <input
                type="text"
                list="claremm-colors"
                value={color}
                onChange={(e) => setColor(e.target.value.toUpperCase())}
                placeholder="Ej. GRIS / BLANCO"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold uppercase focus:border-sky-500 focus:outline-none"
              />
              <datalist id="claremm-colors">
                {KNOWN_COLORS.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>

            <div className="col-span-2 sm:col-span-1">
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Precio Venta ($)
              </label>
              <input
                type="number"
                inputMode="numeric"
                value={precioVenta}
                onChange={(e) => setPrecioVenta(e.target.value)}
                placeholder="1999"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Marca</label>
              <input
                type="text"
                list="claremm-brands"
                value={marca}
                onChange={(e) => setMarca(e.target.value.toUpperCase())}
                placeholder="Ej. OCMI / FOLEY'S"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold uppercase focus:border-sky-500 focus:outline-none"
              />
              <datalist id="claremm-brands">
                {settings.knownBrands.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Material / Acabado
              </label>
              <input
                type="text"
                list="claremm-materials"
                value={materialAcabado}
                onChange={(e) => setMaterialAcabado(e.target.value.toUpperCase())}
                placeholder="Ej. TEXTIL / PIEL"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold uppercase focus:border-sky-500 focus:outline-none"
              />
              <datalist id="claremm-materials">
                {settings.knownMaterials.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Nota / Caja (Obs.)
              </label>
              <input
                type="text"
                value={notaManual}
                onChange={(e) => setNotaManual(e.target.value.toUpperCase())}
                placeholder="Ej. C2"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold uppercase focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Clasificación 1-tap segmented control */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-600">
              Clasificación / Género
            </label>
            <div className="flex flex-wrap gap-1.5">
              {CLASIFICACION_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    setClasificacion(opt);
                    setConfirmedRuleId(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    clasificacion === opt
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          {/* Sublinea input + quick chips */}
          <div>
            <div className="flex items-center justify-between">
              <label className="mb-1 block text-xs font-semibold text-slate-600">Sublínea</label>
              <input
                type="text"
                value={sublinea}
                onChange={(e) => {
                  setSublinea(e.target.value.toUpperCase());
                  setConfirmedRuleId(null);
                }}
                placeholder="BLUSA, PANTALON, VESTIDO..."
                className="w-48 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold uppercase focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {QUICK_SUBLINEAS.map((sub) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => {
                    setSublinea(sub);
                    setConfirmedRuleId(null);
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    sublinea === sub
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {sub}
                </button>
              ))}
            </div>
          </div>

          {/* Size + Quantity row */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[130px] flex-1">
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Talla (numérica o letra)
                </label>
                <input
                  ref={sizeInputRef}
                  type="text"
                  value={rawSize}
                  onChange={(e) => {
                    setRawSize(e.target.value.toUpperCase());
                    setConfirmedRuleId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      void handleSaveCurrentPiece();
                    }
                  }}
                  placeholder="Ej. 40.0, 48, M, EG"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-extrabold uppercase focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Cantidad</label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="rounded-lg border border-slate-300 bg-white p-2 text-slate-700 hover:bg-slate-100"
                    aria-label="Restar 1"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                    className="w-14 rounded-lg border border-slate-300 bg-white py-2 text-center text-sm font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => q + 1)}
                    className="rounded-lg border border-slate-300 bg-white p-2 text-slate-700 hover:bg-slate-100"
                    aria-label="Sumar 1"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => q + 5)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    +5
                  </button>
                </div>
              </div>
            </div>

            {/* 1-tap quick sizes */}
            <div className="mt-2.5 flex flex-wrap gap-1">
              {QUICK_SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => {
                    setRawSize(sz);
                    setConfirmedRuleId(null);
                  }}
                  className={`rounded-md px-2 py-1 text-xs font-bold transition ${
                    normalizeUpper(rawSize) === sz
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-700 hover:border-sky-400'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Right: Strict AIO Linea Matcher + Product Photo <= 100KB */}
        <div className="space-y-4 lg:col-span-5">
          {/* AIO Strict Linea & Corrida Card */}
          <section
            className={`rounded-2xl border p-4 shadow-sm ${
              effectiveNeedsReview
                ? 'border-amber-300 bg-amber-50/70'
                : 'border-emerald-200 bg-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-slate-700" />
                <h2 className="text-sm font-bold tracking-wide text-slate-800 uppercase">
                  2. Cuadre Estricto AIO
                </h2>
              </div>
              {effectiveNeedsReview ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-200 px-2.5 py-0.5 text-xs font-bold text-amber-950">
                  <AlertTriangle className="h-3 w-3" />
                  Confirmar / Revisión
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                  <Sparkles className="h-3 w-3" />
                  Cuadre Exacto
                </span>
              )}
            </div>

            {selectedCandidate && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-xs font-medium text-slate-500">Línea seleccionada AIO</div>
                <div className="mt-0.5 text-sm font-extrabold text-slate-900">
                  {selectedCandidate.rule.linea}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                    Corrida: {selectedCandidate.rule.corridaText}
                  </span>
                  <span className="rounded-md bg-sky-100 px-2 py-0.5 font-bold text-sky-800">
                    Columna Excel: {selectedCandidate.mappedSizeColumn}
                  </span>
                </div>
                {selectedCandidate.sizeNote && (
                  <p className="mt-1.5 text-[11px] font-medium text-slate-500">
                    Nota automática en Observaciones: <strong>{selectedCandidate.sizeNote}</strong>
                  </p>
                )}
              </div>
            )}

            {/* Compatible candidates ordered by probability for 1-tap confirmation */}
            {matchResult.candidates.length > 0 && (
              <div className="mt-3">
                <div className="mb-1.5 text-xs font-semibold text-slate-600">
                  Opciones compatibles ({matchResult.candidates.length}) · 1 toque para confirmar:
                </div>
                <div className="flex flex-col gap-1.5">
                  {matchResult.candidates.map((cand) => {
                    const isSelected = selectedCandidate?.rule.id === cand.rule.id;
                    return (
                      <button
                        key={cand.rule.id}
                        type="button"
                        onClick={() => setConfirmedRuleId(cand.rule.id)}
                        className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition ${
                          isSelected
                            ? 'border-sky-600 bg-sky-50 text-sky-950 ring-1 ring-sky-500'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <div>
                          <div className="font-bold">{cand.rule.linea}</div>
                          <div className="text-[11px] text-slate-500">
                            {cand.rule.corridaText}
                            {cand.reasons[0] ? ` · ${cand.reasons[0]}` : ''}
                          </div>
                        </div>
                        <span
                          className={`ml-2 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            isSelected
                              ? 'bg-sky-600 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {isSelected && confirmedRuleId ? 'Confirmada' : `${cand.score} pts`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Manual fallback dropdown for full AIO catalog */}
            <div className="mt-3">
              <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                Catálogo completo AIO (selección manual):
              </label>
              <select
                value={selectedCandidate?.rule.id ?? ''}
                onChange={(e) => setConfirmedRuleId(e.target.value || null)}
                className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800"
              >
                {lineaRules.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.linea} ({r.corridaText})
                  </option>
                ))}
              </select>
            </div>
          </section>

          {/* Product Photo Capture (<=100KB JPG + Auto-Reuse) */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold tracking-wide text-slate-800 uppercase">
                3. Foto Producto (.jpg ≤ 100 KB)
              </h2>
              {computedPhotoKey && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                  {computedPhotoKey}
                </span>
              )}
            </div>

            {existingPhoto && photoPreviewUrl ? (
              <div className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5">
                <img
                  src={photoPreviewUrl}
                  alt={existingPhoto.photoKey}
                  className="h-20 w-20 rounded-lg border border-emerald-200 bg-white object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                    <CheckCircle2 className="h-3 w-3" />
                    Foto reutilizada lista
                  </div>
                  <div className="mt-1 truncate font-mono text-xs font-bold text-slate-800">
                    {existingPhoto.photoKey}
                  </div>
                  <div className="text-xs text-slate-600">
                    {(existingPhoto.sizeBytes / 1024).toFixed(1)} KB · {existingPhoto.width}×
                    {existingPhoto.height}px
                  </div>
                  <label className="mt-1.5 inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-sky-700 hover:underline">
                    <RefreshCw className="h-3 w-3" />
                    Reemplazar foto
                    <input
                      ref={productPhotoInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => void handleProductPhotoSelected(e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>
            ) : (
              <label className="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center transition hover:border-sky-400 hover:bg-sky-50/40">
                <ImageIcon className="h-7 w-7 text-slate-400" />
                <span className="mt-1.5 text-sm font-bold text-slate-700">
                  {compressingPhoto
                    ? 'Comprimiendo a .jpg ≤ 100 KB...'
                    : 'Tomar o Subir Foto del Producto'}
                </span>
                <span className="mt-0.5 text-xs text-slate-500">
                  Se comprime automáticamente a .jpg ≤ 100 KB y se reutiliza para otras tallas del
                  mismo Estilo y Color.
                </span>
                <input
                  ref={productPhotoInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => void handleProductPhotoSelected(e.target.files?.[0])}
                />
              </label>
            )}
          </section>
        </div>
      </div>

      {/* 4. Pre-Save Excel Row Preview */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
            <h2 className="text-sm font-bold tracking-wide text-slate-800 uppercase">
              4. Vista Previa en Excel (&ldquo;Inventario Calzado&rdquo;) — Antes de Guardar
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pendingExcelPreview.isReadyToSave ? (
              pendingExcelPreview.existingRowCount > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-bold text-sky-900">
                  Consolidará en fila existente (+{pendingExcelPreview.quantity} →{' '}
                  {pendingExcelPreview.projectedRowTotal} pzas totales)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-900">
                  Creará 1 fila nueva en Excel ({pendingExcelPreview.quantity} pzas)
                </span>
              )
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                Falta Estilo o Color para completar fila
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowAllExcelCols((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Eye className="h-3.5 w-3.5" />
              {showAllExcelCols ? 'Vista compacta' : 'Ver todas las columnas'}
            </button>
          </div>
        </div>

        {/* Horizontal Excel-style row preview (A..BU) */}
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[920px] border-collapse text-left text-xs">
            <thead className="bg-slate-900 text-[11px] text-white">
              <tr>
                <th className="px-2.5 py-2">A: Estilo</th>
                <th className="px-2.5 py-2">B: Color</th>
                <th className="px-2.5 py-2">C: Precio</th>
                <th className="px-2.5 py-2">D: Marca</th>
                {showAllExcelCols && <th className="px-2.5 py-2">E: Proveedor</th>}
                {showAllExcelCols && <th className="px-2.5 py-2">F: Temporada</th>}
                <th className="px-2.5 py-2">G: Sublinea</th>
                {showAllExcelCols && <th className="px-2.5 py-2">H: Depto</th>}
                <th className="px-2.5 py-2">I: Clasif</th>
                <th className="px-2.5 py-2">J: Linea (AIO)</th>
                <th className="px-2.5 py-2">K: Corrida</th>
                <th className="px-2.5 py-2">L: Material</th>
                {showAllExcelCols && <th className="px-2.5 py-2">Q: Catálogo</th>}
                {showAllExcelCols && <th className="px-2.5 py-2">R: Status</th>}
                <th className="px-2.5 py-2">S: Observaciones</th>
                {showAllExcelCols && <th className="px-2.5 py-2">T: Costo</th>}
                <th className="bg-sky-900 px-2.5 py-2 text-center">
                  Col Talla ({pendingExcelPreview.mappedSizeColumn})
                </th>
                <th className="bg-emerald-900 px-2.5 py-2 text-center">
                  BU: Total (=SUM)
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                className={
                  pendingExcelPreview.isReadyToSave
                    ? 'bg-emerald-50/40 font-semibold text-slate-900'
                    : 'bg-amber-50/40 text-slate-500'
                }
              >
                <td className="px-2.5 py-2 font-extrabold">
                  {pendingExcelPreview.estilo || '—'}
                </td>
                <td className="px-2.5 py-2 font-bold">
                  {pendingExcelPreview.color || '—'}
                </td>
                <td className="px-2.5 py-2 font-bold">
                  ${pendingExcelPreview.precioVenta.toLocaleString('es-MX')}
                </td>
                <td className="px-2.5 py-2">{pendingExcelPreview.marca || '—'}</td>
                {showAllExcelCols && (
                  <td className="px-2.5 py-2">{pendingExcelPreview.proveedor || '—'}</td>
                )}
                {showAllExcelCols && (
                  <td className="px-2.5 py-2">{pendingExcelPreview.temporada}</td>
                )}
                <td className="px-2.5 py-2">{pendingExcelPreview.sublinea || '—'}</td>
                {showAllExcelCols && (
                  <td className="px-2.5 py-2">{pendingExcelPreview.departamento}</td>
                )}
                <td className="px-2.5 py-2">{pendingExcelPreview.clasificacion}</td>
                <td className="px-2.5 py-2 font-bold text-slate-900">
                  {pendingExcelPreview.linea || '—'}
                </td>
                <td className="px-2.5 py-2 font-mono text-[11px]">
                  {pendingExcelPreview.corridaTallas || '—'}
                </td>
                <td className="px-2.5 py-2">{pendingExcelPreview.materialAcabado}</td>
                {showAllExcelCols && (
                  <td className="px-2.5 py-2">{pendingExcelPreview.catalogo}</td>
                )}
                {showAllExcelCols && (
                  <td className="px-2.5 py-2">{pendingExcelPreview.status}</td>
                )}
                <td className="px-2.5 py-2 text-[11px]">
                  {pendingExcelPreview.observaciones || '—'}
                </td>
                {showAllExcelCols && (
                  <td className="px-2.5 py-2 text-center">{pendingExcelPreview.costo}</td>
                )}
                <td className="bg-sky-50 px-2.5 py-2 text-center font-extrabold text-sky-900">
                  +{pendingExcelPreview.quantity}
                  {pendingExcelPreview.existingSameSizePieces > 0 && (
                    <span className="block text-[10px] font-semibold text-sky-700">
                      (acum: {pendingExcelPreview.projectedSizeTotal})
                    </span>
                  )}
                </td>
                <td className="bg-emerald-50 px-2.5 py-2 text-center font-extrabold text-emerald-900">
                  {pendingExcelPreview.projectedRowTotal}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
          <span>
            Archivo foto asociado:{' '}
            <strong className="font-mono text-slate-800">
              {pendingExcelPreview.photoKey || '<ESTILO>-<COLOR>.jpg'}
            </strong>{' '}
            {existingPhoto ? (
              <span className="font-bold text-emerald-700">
                (Lista: {(existingPhoto.sizeBytes / 1024).toFixed(1)} KB ✓)
              </span>
            ) : (
              <span className="font-semibold text-amber-700">(Pendiente de foto .jpg)</span>
            )}
          </span>
          <span>
            Columnas vacías en plantilla (M..P: Suela/Plantillas/Tacón/Forro) quedan limpias para
            ropa/accesorios.
          </span>
        </div>
      </section>

      {/* Sticky Bottom Save Action */}
      <div className="fixed right-0 bottom-16 left-0 z-30 border-t border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur md:bottom-0 md:pl-64">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="hidden text-xs text-slate-600 sm:block">
            {estilo && color ? (
              <span>
                Siguiente registro: <strong>{estilo}</strong> · <strong>{color}</strong> · Talla{' '}
                <strong>{rawSize || '1.0'}</strong> (x{quantity})
              </span>
            ) : (
              <span>Escanea código, etiqueta o llena Estilo y Color para guardar</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleSaveCurrentPiece()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-extrabold text-white shadow-md hover:bg-emerald-700 active:scale-[0.99] sm:w-auto"
          >
            <Save className="h-4 w-4" />
            <span>
              Guardar Pieza {burstMode ? 'y Siguiente Talla' : 'y Limpiar'}
            </span>
          </button>
        </div>
      </div>

      <BarcodeModal
        open={barcodeModalOpen}
        onClose={() => setBarcodeModalOpen(false)}
        onDetected={(code) => {
          setBarcodeModalOpen(false);
          applySessionBarcode(code);
        }}
      />
    </div>
  );
}
