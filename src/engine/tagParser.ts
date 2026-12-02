import { KNOWN_COLORS } from '../data/aioCatalog';
import type { AppSettings, FieldConfidence, ParsedTagData } from '../types/inventory';

export function normalizeUpper(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export function stripAccentsExceptEnie(value: string): string {
  return value
    .replace(/[ÁÀÄÂ]/g, 'A')
    .replace(/[ÉÈËÊ]/g, 'E')
    .replace(/[ÍÌÏÎ]/g, 'I')
    .replace(/[ÓÒÖÔ]/g, 'O')
    .replace(/[ÚÙÜÛ]/g, 'U')
    .replace(/[áàäâ]/g, 'a')
    .replace(/[éèëê]/g, 'e')
    .replace(/[íìïî]/g, 'i')
    .replace(/[óòöô]/g, 'o')
    .replace(/[úùüû]/g, 'u');
}

export function sanitizeFilenameSegment(value: string): string {
  const withoutControl = [...normalizeUpper(value)]
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('');
  const clean = withoutControl
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+/g, '_');
  return clean || 'SIN_DATO';
}

export function buildPhotoFilename(estilo: string, color: string): string {
  const e = sanitizeFilenameSegment(estilo);
  const c = sanitizeFilenameSegment(color);
  return `${e}-${c}.jpg`;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

/**
 * Repairs common OCR digit/letter substitutions inside numeric strings (prices, sizes).
 */
export function repairNumericOcrToken(token: string): string {
  return token
    .replace(/[OoQD]/g, '0')
    .replace(/[Il|!]/g, '1')
    .replace(/[Zz]/g, '2')
    .replace(/B/g, '8')
    .replace(/,/g, '.');
}

/**
 * Repairs common OCR substitutions inside alphabetic words (colors, materials).
 */
function repairWordOcrNoise(word: string): string {
  return stripAccentsExceptEnie(normalizeUpper(word))
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
    .replace(/3/g, 'E')
    .replace(/5/g, 'S')
    .replace(/8/g, 'B')
    .replace(/[^A-ZÑ´']/g, '');
}

function fuzzyMatchDictionary(token: string, candidates: string[], maxDist = 1): string | null {
  const clean = repairWordOcrNoise(token);
  if (!clean || clean.length < 3) return null;

  for (const cand of candidates) {
    const cClean = stripAccentsExceptEnie(normalizeUpper(cand)).replace(/[^A-ZÑ´']/g, '');
    if (clean === cClean) return normalizeUpper(cand);
  }

  let best: string | null = null;
  let bestDist = maxDist + 1;
  for (const cand of candidates) {
    const cClean = stripAccentsExceptEnie(normalizeUpper(cand)).replace(/[^A-ZÑ´']/g, '');
    if (Math.abs(clean.length - cClean.length) > maxDist) continue;
    const allowed = cClean.length >= 6 ? Math.min(2, maxDist + 1) : maxDist;
    const dist = levenshtein(clean, cClean);
    if (dist <= allowed && dist < bestDist) {
      bestDist = dist;
      best = normalizeUpper(cand);
    }
  }
  return best;
}

/**
 * Splits a combined token like "TEXTILOCMI", "TEXTILCHATRE", "TEXT1LOCMI", or "PIELFLEXI"
 * into materialAcabado and marca using known dictionaries + fuzzy OCR repair.
 */
export function splitAcabadoMarca(
  token: string,
  knownMaterials: string[],
  knownBrands: string[],
): { materialAcabado: string; marca: string } {
  const upper = normalizeUpper(token).replace(/[^A-Z0-9Ñ´']/g, '');
  if (!upper) return { materialAcabado: '', marca: '' };

  const sortedMaterials = [...knownMaterials].sort((a, b) => b.length - a.length);
  const sortedBrands = [...knownBrands].sort((a, b) => b.length - a.length);

  // 1. Exact material prefix match (e.g., TEXTIL + OCMI, TEXTIL + CHATRE)
  for (const mat of sortedMaterials) {
    const cleanMat = normalizeUpper(mat).replace(/[^A-Z0-9Ñ]/g, '');
    if (upper === cleanMat) {
      return { materialAcabado: cleanMat, marca: '' };
    }
    if (upper.startsWith(cleanMat) && upper.length > cleanMat.length) {
      const rest = upper.slice(cleanMat.length);
      const matchedBrand = fuzzyMatchDictionary(rest, sortedBrands, 1);
      return { materialAcabado: cleanMat, marca: matchedBrand ?? rest };
    }
  }

  // 2. Fuzzy material prefix match (e.g. "TEXT1LOCMI", "T3XTILCHATRE", "TEXILOCMI")
  const alphaToken = repairWordOcrNoise(upper);
  for (const mat of sortedMaterials) {
    const cleanMat = stripAccentsExceptEnie(normalizeUpper(mat)).replace(/[^A-ZÑ]/g, '');
    if (cleanMat.length < 4) continue;
    if (alphaToken.startsWith(cleanMat) && alphaToken.length > cleanMat.length) {
      const rest = alphaToken.slice(cleanMat.length);
      const matchedBrand = fuzzyMatchDictionary(rest, sortedBrands, 1);
      return { materialAcabado: cleanMat, marca: matchedBrand ?? rest };
    }
    // Check prefix edit distance <= 1 for OCR-dropped or substituted letters in material
    for (const prefixLen of [cleanMat.length - 1, cleanMat.length, cleanMat.length + 1]) {
      if (prefixLen >= 4 && alphaToken.length > prefixLen) {
        const prefix = alphaToken.slice(0, prefixLen);
        if (levenshtein(prefix, cleanMat) <= 1) {
          const rest = alphaToken.slice(prefixLen);
          const matchedBrand = fuzzyMatchDictionary(rest, sortedBrands, 1);
          return { materialAcabado: cleanMat, marca: matchedBrand ?? rest };
        }
      }
    }
  }

  // 3. Known brand suffix match (e.g., ... + OCMI, ... + FLEXI)
  for (const brand of sortedBrands) {
    const cleanBrand = normalizeUpper(brand).replace(/[^A-Z0-9Ñ´']/g, '');
    if (upper === cleanBrand) {
      return { materialAcabado: '', marca: normalizeUpper(brand) };
    }
    if (upper.endsWith(cleanBrand) && upper.length > cleanBrand.length) {
      const prefix = upper.slice(0, upper.length - cleanBrand.length);
      const fuzzyMat = fuzzyMatchDictionary(prefix, sortedMaterials, 1);
      return { materialAcabado: fuzzyMat ?? prefix, marca: normalizeUpper(brand) };
    }
  }

  // 4. Direct fuzzy brand match when token is only brand
  const fuzzyBrand = fuzzyMatchDictionary(upper, sortedBrands, 1);
  if (fuzzyBrand) {
    return { materialAcabado: '', marca: fuzzyBrand };
  }

  return { materialAcabado: '', marca: upper };
}

/**
 * Parses a header line of format:
 *   "<ESTILO> <COLOR> <ACABADO><MARCA>"
 * Also handles OCR merged color+acabado (e.g. "GRISTEXTILOCMI") or noisy separators.
 */
export function parseTopTagLine(
  line: string,
  settings: Pick<AppSettings, 'knownBrands' | 'knownMaterials'>,
): {
  estilo: string;
  color: string;
  materialAcabado: string;
  marca: string;
} {
  const cleanLine = normalizeUpper(line)
    .replace(/[|•·~_=*]+/g, ' ')
    .replace(/\s*-\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanLine) {
    return { estilo: '', color: '', materialAcabado: '', marca: '' };
  }

  const tokens = cleanLine.split(' ').filter(Boolean);
  if (tokens.length === 1) {
    return { estilo: tokens[0], color: '', materialAcabado: '', marca: '' };
  }

  const estilo = tokens[0];
  const restTokens = tokens.slice(1);
  const restJoined = restTokens.join(' ');
  const sortedColors = [...KNOWN_COLORS].sort((a, b) => b.length - a.length);

  // 1. Exact multi-word or single-word color match
  for (const color of sortedColors) {
    const colorRegex = new RegExp(`^${color.replace(/\s+/g, '\\s+')}(?:\\s+(.*))?$`);
    const match = restJoined.match(colorRegex);
    if (match) {
      const tail = (match[1] ?? '').trim();
      if (!tail) {
        return { estilo, color, materialAcabado: '', marca: '' };
      }
      const tailTokens = tail.split(' ').filter(Boolean);
      if (tailTokens.length >= 2) {
        const firstCheck = splitAcabadoMarca(tailTokens[0], settings.knownMaterials, settings.knownBrands);
        if (firstCheck.materialAcabado && !firstCheck.marca) {
          return {
            estilo,
            color,
            materialAcabado: firstCheck.materialAcabado,
            marca: tailTokens.slice(1).join(' '),
          };
        }
      }
      const split = splitAcabadoMarca(tailTokens.join(''), settings.knownMaterials, settings.knownBrands);
      return {
        estilo,
        color,
        materialAcabado: split.materialAcabado,
        marca: split.marca,
      };
    }
  }

  // 2. Fuzzy color match on token[1] (e.g. "GR1S" -> "GRIS", "BLANC0" -> "BLANCO")
  const fuzzyColor = fuzzyMatchDictionary(restTokens[0], sortedColors, 1);
  if (fuzzyColor) {
    const tail = restTokens.slice(1);
    if (tail.length >= 2) {
      const firstCheck = splitAcabadoMarca(tail[0], settings.knownMaterials, settings.knownBrands);
      if (firstCheck.materialAcabado && !firstCheck.marca) {
        return {
          estilo,
          color: fuzzyColor,
          materialAcabado: firstCheck.materialAcabado,
          marca: tail.slice(1).join(' '),
        };
      }
    }
    const split = splitAcabadoMarca(tail.join(''), settings.knownMaterials, settings.knownBrands);
    return {
      estilo,
      color: fuzzyColor,
      materialAcabado: split.materialAcabado,
      marca: split.marca,
    };
  }

  // 3. Check if OCR concatenated color + acabado (e.g. "GRISTEXTILOCMI")
  const compactRest = restTokens.join('');
  for (const color of sortedColors) {
    const cClean = color.replace(/\s+/g, '');
    if (compactRest.startsWith(cClean) && compactRest.length > cClean.length + 2) {
      const tail = compactRest.slice(cClean.length);
      const split = splitAcabadoMarca(tail, settings.knownMaterials, settings.knownBrands);
      return {
        estilo,
        color,
        materialAcabado: split.materialAcabado,
        marca: split.marca,
      };
    }
  }

  // 4. Fallback: token[1] as color, rest as acabado+marca
  const color = restTokens[0] ?? '';
  const tail = restTokens.slice(1);
  if (tail.length >= 2) {
    const firstCheck = splitAcabadoMarca(tail[0], settings.knownMaterials, settings.knownBrands);
    if (firstCheck.materialAcabado && !firstCheck.marca) {
      return {
        estilo,
        color,
        materialAcabado: firstCheck.materialAcabado,
        marca: tail.slice(1).join(' '),
      };
    }
  }
  const split = splitAcabadoMarca(tail.join(''), settings.knownMaterials, settings.knownBrands);
  return {
    estilo,
    color,
    materialAcabado: split.materialAcabado,
    marca: split.marca,
  };
}

export function extractPrice(text: string): number | null {
  const upper = normalizeUpper(text);

  // 1. Explicit currency symbol ($ or OCR-confused S/§ before digits like S1999.0 or $ 1,999.00)
  const currencyMatches = [
    ...upper.matchAll(/(?:\$|§|(?:^|\s)S(?=[0-9]))\s*([0-9OIl,.\s]{2,10})/gm),
  ];
  for (const m of currencyMatches) {
    const withoutThousands = m[1].replace(/\s+/g, '').replace(/,(?=[0-9OIl]{3}(?:\D|$))/g, '');
    const repaired = repairNumericOcrToken(withoutThousands);
    const numMatch = repaired.match(/^([0-9]{2,6})(?:\.([0-9]{1,2}))?/);
    if (numMatch) {
      const val = Math.round(Number(`${numMatch[1]}${numMatch[2] ? `.${numMatch[2]}` : ''}`));
      if (Number.isFinite(val) && val >= 20 && val <= 50000) return val;
    }
  }

  // 2. Explicit PRECIO / PVP label
  const labelMatch = upper.match(
    /(?:PRECIO|P\.?V\.?P\.?|VENTA)\s*:?\s*\$?\s*([0-9OIl,]{2,7})(?:\.[0-9OIl]{1,2})?/,
  );
  if (labelMatch) {
    const repaired = repairNumericOcrToken(labelMatch[1]).replace(/\./g, '');
    const parsed = Math.round(Number(repaired));
    if (Number.isFinite(parsed) && parsed >= 20 && parsed <= 50000) return parsed;
  }

  // 3. Fallback: standalone line with decimal price >= 50.0 (e.g. "1999.0", "599.00")
  // Avoids confusing sizes <= 60 (like "40.0") or 6-digit style codes without decimals ("221750")
  const lines = upper.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (/(?:TALLA|SIZE|SZ)/.test(line)) continue;
    const repairedLine = repairNumericOcrToken(line).replace(/\s+/g, '');
    const decPrice = repairedLine.match(/^([0-9]{2,5})\.([0-9]{1,2})$/);
    if (decPrice) {
      const val = Math.round(Number(`${decPrice[1]}.${decPrice[2]}`));
      if (val >= 65 && val <= 50000) return val;
    }
  }

  return null;
}

export function extractSize(text: string): string {
  const upper = normalizeUpper(text);

  // 1. Explicit TALLA / SIZE label (repairs OCR 40.O -> 40.0, 4O -> 40)
  const explicitMatch = upper.match(
    /(?:TALLA|TALL|SIZE|SZ|T\.?\s*:)\s*:?\s*(UNITALLA|TALLA\s+UNICA|UNICA|EEG|XXL|2XL|3XL|4XL|E\.?G\.?|X\.?L\.?|CH|M|G|L|S|XS|[0-9OIl]{1,2}(?:[.,][05O])?)/,
  );
  if (explicitMatch) {
    const raw = explicitMatch[1].trim();
    if (/[A-Z]/.test(raw) && !/^[0-9OIl.,]+$/.test(raw) && !/^[0-9OIl]{1,2}\.O$/.test(raw)) {
      return raw.replace(/\./g, '');
    }
    const repaired = repairNumericOcrToken(raw);
    if (/^[0-9]{1,2}(\.[05])?$/.test(repaired)) return repaired;
  }

  const lines = upper.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // 2. Standalone letter sizes on their own line
  for (const line of lines) {
    const compact = line.replace(/\./g, '').trim();
    if (/^(UNITALLA|TALLA UNICA|UNICA|EEG|XXL|2XL|3XL|4XL|EG|XL|CH|XS|M|G|S|L)$/.test(compact)) {
      return compact;
    }
  }

  // 3. Standalone numeric size line (0..60, e.g. "40.0", "48", "28.5") avoiding prices ($)
  for (const line of lines) {
    if (line.includes('$') || line.includes('§')) continue;
    const repaired = repairNumericOcrToken(line).replace(/\s+/g, '');
    const numMatch = repaired.match(/^([0-9]{1,2}(?:\.[05])?)$/);
    if (numMatch) {
      const val = Number(numMatch[1]);
      if (val >= 0 && val <= 60) {
        return numMatch[1];
      }
    }
  }

  // 4. Inline decimal size token (1..59.5) not preceded by $
  const decMatches = [...upper.matchAll(/(?:^|\s)([1-5]?[0-9]\.[05])(?:\s|$)/g)];
  for (const m of decMatches) {
    const idx = m.index ?? 0;
    const before = upper.slice(Math.max(0, idx - 2), idx);
    if (!before.includes('$') && Number(m[1]) <= 60) {
      return m[1];
    }
  }

  // 5. Inline letter size token
  const letterInline = upper.match(/(?:^|\s)(UNITALLA|EEG|XXL|2XL|3XL|EG|XL|CH|XS)(?:\s|$)/);
  if (letterInline) {
    return letterInline[1];
  }

  return '';
}

export function extractHandwrittenNotes(lines: string[], matchedTopLine: string): string {
  const notes: string[] = [];
  for (const raw of lines) {
    const line = normalizeUpper(raw);
    if (!line || line === matchedTopLine) continue;
    if (line.includes('$') || line.includes('§')) continue;
    const shortNote = line.match(
      /^([A-Z]{1,3}\s?-?\s?[0-9]{1,3}|CAJA\s*[0-9]+|ESTANTE\s*[A-Z0-9]+|RACK\s*[A-Z0-9]+)$/,
    );
    if (shortNote && !/^(CH|EG|XL|XS|XXL|2XL|3XL|4XL|T[0-9]+)$/.test(shortNote[1])) {
      notes.push(shortNote[1].replace(/\s+/g, ''));
    }
  }
  return notes.join(' | ');
}

function detectClasificacionHint(upperAll: string): string {
  if (/\bNIÑAS?\b/.test(upperAll)) return 'NIÑAS';
  if (/\bNIÑOS?\b/.test(upperAll)) return 'NIÑOS';
  if (/\bCABALLERO\b|\bHOMBRE\b|\bMEN\b/.test(upperAll)) return 'CABALLERO';
  if (/\bDAMA\b|\bMUJER\b|\bWOMEN\b|\bFEMENIL\b/.test(upperAll)) return 'DAMA';
  if (/\bACCESORIOS?\b|\bBOLSA\b|\bMOCHILA\b|\bCINTURON\b/.test(upperAll)) return 'ACCESORIOS';
  return '';
}

export function parseTagText(rawText: string, settings: AppSettings): ParsedTagData {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => normalizeUpper(l))
    .filter(Boolean);

  const confidenceNotes: string[] = [];

  // Score candidate lines to locate "<ESTILO> <COLOR> <ACABADO><MARCA>"
  let topLine = '';
  let bestTopScore = -1;

  for (const line of lines) {
    if (line.startsWith('$') || line.startsWith('§')) continue;
    if (/^(TALLA|SIZE|PRECIO|P\.?V\.?P\.?)\b/.test(line)) continue;

    const tokens = line.split(' ').filter(Boolean);
    if (tokens.length < 2) continue;

    let score = Math.min(tokens.length, 4);
    const hasKnownColor = KNOWN_COLORS.some(
      (c) => line.includes(` ${c}`) || line.endsWith(c) || fuzzyMatchDictionary(tokens[1] ?? '', [c], 1) !== null,
    );
    const hasKnownMaterial = settings.knownMaterials.some((m) =>
      repairWordOcrNoise(line).includes(stripAccentsExceptEnie(normalizeUpper(m))),
    );
    const hasKnownBrand = settings.knownBrands.some((b) =>
      repairWordOcrNoise(line).includes(stripAccentsExceptEnie(normalizeUpper(b)).replace(/[^A-ZÑ]/g, '')),
    );
    // Prefer lines starting with alphanumeric style code (e.g. LIBETY or 221750)
    if (/^[A-Z0-9]{3,16}$/.test(tokens[0])) score += 3;
    if (hasKnownColor) score += 6;
    if (hasKnownMaterial) score += 5;
    if (hasKnownBrand) score += 5;

    if (score > bestTopScore) {
      bestTopScore = score;
      topLine = line;
    }
  }

  if (!topLine && lines.length > 0) {
    topLine = lines.find((l) => !l.startsWith('$') && !l.startsWith('§')) ?? lines[0];
  }

  const topParsed = parseTopTagLine(topLine, settings);
  const precioVenta = extractPrice(rawText);
  const rawSize = extractSize(rawText);
  const observaciones = extractHandwrittenNotes(lines, topLine);

  const upperAll = normalizeUpper(rawText);
  const sublineaHint =
    settings.knownSublineas.find((sub) =>
      new RegExp(`\\b${normalizeUpper(sub)}\\b`).test(upperAll),
    ) ?? '';
  const clasificacionHint = detectClasificacionHint(upperAll);

  const colorIsKnown = KNOWN_COLORS.includes(topParsed.color);
  const estiloConf: FieldConfidence =
    topParsed.estilo.length >= 3 && /^[A-Z0-9-]+$/.test(topParsed.estilo)
      ? colorIsKnown || topParsed.materialAcabado
        ? 'high'
        : 'medium'
      : 'low';
  const colorConf: FieldConfidence = colorIsKnown
    ? 'high'
    : topParsed.color
      ? 'medium'
      : 'low';
  const matConf: FieldConfidence = topParsed.materialAcabado ? 'high' : 'low';
  const marcaConf: FieldConfidence = topParsed.marca
    ? settings.knownBrands.some((b) => normalizeUpper(b) === topParsed.marca)
      ? 'high'
      : 'medium'
    : 'low';
  const sizeConf: FieldConfidence = rawSize ? 'high' : 'low';
  const priceConf: FieldConfidence = precioVenta !== null ? 'high' : 'low';

  if (!topParsed.estilo) confidenceNotes.push('No se detectó Estilo con claridad');
  if (!topParsed.color) confidenceNotes.push('No se detectó Color con claridad');
  if (!rawSize) confidenceNotes.push('No se detectó Talla');
  if (precioVenta === null) confidenceNotes.push('No se detectó Precio');

  return {
    rawText,
    matchedTopLine: topLine,
    estilo: topParsed.estilo,
    color: topParsed.color,
    materialAcabado: topParsed.materialAcabado,
    marca: topParsed.marca,
    rawSize,
    precioVenta,
    observaciones,
    sublineaHint,
    clasificacionHint,
    confidenceNotes,
    fieldConfidence: {
      estilo: estiloConf,
      color: colorConf,
      materialAcabado: matConf,
      marca: marcaConf,
      rawSize: sizeConf,
      precioVenta: priceConf,
    },
  };
}

const CONFIDENCE_RANK: Record<FieldConfidence, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * Combines two OCR passes (e.g. grayscale contrast-stretched + adaptive binarized)
 * keeping the highest-confidence extracted value per field.
 */
export function mergeParsedTagResults(primary: ParsedTagData, secondary: ParsedTagData): ParsedTagData {
  const pick = <T>(
    aVal: T,
    aConf: FieldConfidence,
    bVal: T,
    bConf: FieldConfidence,
    isEmpty: (v: T) => boolean,
  ): { val: T; conf: FieldConfidence } => {
    if (isEmpty(aVal) && !isEmpty(bVal)) return { val: bVal, conf: bConf };
    if (!isEmpty(aVal) && isEmpty(bVal)) return { val: aVal, conf: aConf };
    if (CONFIDENCE_RANK[bConf] > CONFIDENCE_RANK[aConf] && !isEmpty(bVal)) {
      return { val: bVal, conf: bConf };
    }
    return { val: aVal, conf: aConf };
  };

  const estilo = pick(
    primary.estilo,
    primary.fieldConfidence.estilo,
    secondary.estilo,
    secondary.fieldConfidence.estilo,
    (v) => !v,
  );
  const color = pick(
    primary.color,
    primary.fieldConfidence.color,
    secondary.color,
    secondary.fieldConfidence.color,
    (v) => !v,
  );
  const material = pick(
    primary.materialAcabado,
    primary.fieldConfidence.materialAcabado,
    secondary.materialAcabado,
    secondary.fieldConfidence.materialAcabado,
    (v) => !v,
  );
  const marca = pick(
    primary.marca,
    primary.fieldConfidence.marca,
    secondary.marca,
    secondary.fieldConfidence.marca,
    (v) => !v,
  );
  const size = pick(
    primary.rawSize,
    primary.fieldConfidence.rawSize,
    secondary.rawSize,
    secondary.fieldConfidence.rawSize,
    (v) => !v,
  );
  const price = pick(
    primary.precioVenta,
    primary.fieldConfidence.precioVenta,
    secondary.precioVenta,
    secondary.fieldConfidence.precioVenta,
    (v) => v === null,
  );

  const confidenceNotes: string[] = [];
  if (!estilo.val) confidenceNotes.push('No se detectó Estilo con claridad');
  if (!color.val) confidenceNotes.push('No se detectó Color con claridad');
  if (!size.val) confidenceNotes.push('No se detectó Talla');
  if (price.val === null) confidenceNotes.push('No se detectó Precio');

  const mergedObs = [primary.observaciones, secondary.observaciones]
    .flatMap((o) => o.split('|').map((s) => s.trim()).filter(Boolean))
    .filter((v, idx, arr) => arr.indexOf(v) === idx)
    .join(' | ');

  return {
    rawText: [primary.rawText.trim(), secondary.rawText.trim()].filter(Boolean).join('\n--- PASS 2 ---\n'),
    matchedTopLine: primary.matchedTopLine || secondary.matchedTopLine,
    estilo: estilo.val,
    color: color.val,
    materialAcabado: material.val,
    marca: marca.val,
    rawSize: size.val,
    precioVenta: price.val,
    observaciones: mergedObs,
    sublineaHint: primary.sublineaHint || secondary.sublineaHint,
    clasificacionHint: primary.clasificacionHint || secondary.clasificacionHint,
    confidenceNotes,
    fieldConfidence: {
      estilo: estilo.conf,
      color: color.conf,
      materialAcabado: material.conf,
      marca: marca.conf,
      rawSize: size.conf,
      precioVenta: price.conf,
    },
  };
}
