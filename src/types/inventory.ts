export const SIZE_COLUMNS = [
  '1.0',
  '9.0', '9.5',
  '10.0', '10.5',
  '11.0', '11.5',
  '12.0', '12.5',
  '13.0', '13.5',
  '14.0', '14.5',
  '15.0', '15.5',
  '16.0', '16.5',
  '17.0', '17.5',
  '18.0', '18.5',
  '19.0', '19.5',
  '20.0', '20.5',
  '21.0', '21.5',
  '22.0', '22.5',
  '23.0', '23.5',
  '24.0', '24.5',
  '25.0', '25.5',
  '26.0', '26.5',
  '27.0', '27.5',
  '28.0', '28.5',
  '29.0', '29.5',
  '30.0', '30.5',
  '31.0',
  '32.0', '34.0', '36.0', '38.0', '40.0', '42.0',
] as const;

export type SizeColumn = (typeof SIZE_COLUMNS)[number];

export const EXCEL_METADATA_HEADERS = [
  'Estilo',
  'Color',
  'Precio de venta',
  'Marca',
  'Proveedor',
  'Temporada',
  'Sublinea',
  'Departamento',
  'Clasificacion',
  'Linea',
  'Corrida de tallas',
  'Material/Acabado',
  'Suela',
  'Plantillas',
  'Tacon',
  'Forro',
  'Catalogo',
  'Status',
  'Observaciones',
  'Costo',
] as const;

export const EXCEL_HEADERS: readonly string[] = [
  ...EXCEL_METADATA_HEADERS,
  ...SIZE_COLUMNS,
  'Total Existencia',
];

export type LineaCategoryGroup =
  | 'GENERALES'
  | 'PANTALON_DAMA'
  | 'ROPA_CABALLERO'
  | 'ROPA_DAMA'
  | 'ROPA_NINA';

export interface LineaRule {
  id: string;
  /** Exact AIO string — spelling must match AIO system verbatim */
  linea: string;
  /** Exact Corrida string e.g. "28.0 al 48.0 inc 2.0" or "1.0 al 1.0 inc 1.0" */
  corridaText: string;
  minSize: number;
  maxSize: number;
  increment: number;
  categoryGroup: LineaCategoryGroup;
  departamentoDefault: string;
  clasificacionDefault: string;
  sublineaHints: string[];
  brandHints: string[];
  acceptsLetterSizes: boolean;
  isSingleSize?: boolean;
  isGeneralFallback?: boolean;
  priorityWeight?: number;
}

export interface LetterSizeEquivalence {
  letter: string;
  aliases: string[];
  targetColumn: SizeColumn;
  preferredLineaPrefix?: string;
  isExtra?: boolean;
}

export interface AppSettings {
  temporadaDefault: string;
  departamentoDefault: string;
  catalogoDefault: string;
  statusDefault: string;
  observacionesDatePrefix: string;
  localOcrEndpoint: string;
  useLocalOcrEndpoint: boolean;
  autoReusePhoto: boolean;
  knownBrands: string[];
  knownMaterials: string[];
  knownSublineas: string[];
}

export interface CapturedPiece {
  id: string;
  createdAt: number;
  updatedAt: number;
  estilo: string;
  color: string;
  precioVenta: number;
  marca: string;
  proveedor: string;
  temporada: string;
  sublinea: string;
  departamento: string;
  clasificacion: string;
  linea: string;
  corridaTallas: string;
  materialAcabado: string;
  suela: string;
  plantillas: string;
  tacon: string;
  forro: string;
  catalogo: string;
  status: string;
  observaciones: string;
  costo: number;
  rawSize: string;
  mappedSizeColumn: SizeColumn;
  quantity: number;
  needsReview: boolean;
  reviewReason?: string;
  photoKey: string;
}

export interface ProductPhotoRecord {
  photoKey: string;
  estilo: string;
  color: string;
  blob: Blob;
  sizeBytes: number;
  width: number;
  height: number;
  createdAt: number;
}

export interface SessionBarcodeTemplate {
  estilo: string;
  color: string;
  precioVenta: number;
  marca: string;
  proveedor: string;
  sublinea: string;
  departamento: string;
  clasificacion: string;
  linea: string;
  corridaTallas: string;
  materialAcabado: string;
  rawSize?: string;
  observaciones?: string;
}

export interface ConsolidatedInventoryRow {
  consolidationKey: string;
  estilo: string;
  color: string;
  precioVenta: number;
  marca: string;
  proveedor: string;
  temporada: string;
  sublinea: string;
  departamento: string;
  clasificacion: string;
  linea: string;
  corridaTallas: string;
  materialAcabado: string;
  suela: string;
  plantillas: string;
  tacon: string;
  forro: string;
  catalogo: string;
  status: string;
  observaciones: string;
  costo: number;
  sizes: Record<SizeColumn, number>;
  totalExistencia: number;
  sourceCount: number;
  needsReview: boolean;
  photoKey: string;
}

export interface LineaCandidate {
  rule: LineaRule;
  score: number;
  reasons: string[];
  mappedSizeColumn: SizeColumn;
  sizeNote?: string;
}

export interface LineaMatchResult {
  best: LineaCandidate | null;
  candidates: LineaCandidate[];
  isAmbiguous: boolean;
  needsReview: boolean;
  reviewReason?: string;
}

export type FieldConfidence = 'high' | 'medium' | 'low';

export interface ParsedTagData {
  rawText: string;
  matchedTopLine: string;
  estilo: string;
  color: string;
  materialAcabado: string;
  marca: string;
  rawSize: string;
  precioVenta: number | null;
  observaciones: string;
  sublineaHint: string;
  clasificacionHint: string;
  confidenceNotes: string[];
  fieldConfidence: {
    estilo: FieldConfidence;
    color: FieldConfidence;
    materialAcabado: FieldConfidence;
    marca: FieldConfidence;
    rawSize: FieldConfidence;
    precioVenta: FieldConfidence;
  };
}
