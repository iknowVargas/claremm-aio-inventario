import { KNOWN_COLORS } from '../data/aioCatalog';
import type { AppSettings, ParsedTagData } from '../types/inventory';

export function normalizeUpper(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export function stripAccentsExceptEnie(value: string): string {
  // Keep Ñ/ñ intact while normalizing ÁÉÍÓÚÜ to AEIOUU for resilient matching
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

/**
 * Splits a combined token like "TEXTILOCMI", "TEXTILCHATRE", or "PIELFLEXI"
 * into materialAcabado and marca using known dictionaries.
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
    const cleanMat = normalizeUpper(mat);
    if (upper === cleanMat) {
      return { materialAcabado: cleanMat, marca: '' };
    }
    if (upper.startsWith(cleanMat) && upper.length > cleanMat.length) {
      const rest = upper.slice(cleanMat.length);
      return { materialAcabado: cleanMat, marca: rest };
    }
  }

  // 2. Known brand suffix match (e.g., ... + OCMI, ... + FLEXI)
  for (const brand of sortedBrands) {
    const cleanBrand = normalizeUpper(brand).replace(/[^A-Z0-9Ñ´']/g, '');
    if (upper === cleanBrand) {
      return { materialAcabado: '', marca: normalizeUpper(brand) };
    }
    if (upper.endsWith(cleanBrand) && upper.length > cleanBrand.length) {
      const prefix = upper.slice(0, upper.length - cleanBrand.length);
      return { materialAcabado: prefix, marca: normalizeUpper(brand) };
    }
  }

  // 3. Fuzzy OCR correction for common prefixes like "TEXT1L" -> "TEXTIL"
  const ocrTextil = upper.match(/^T[E3]XT[I1L]L(.+)$/);
  if (ocrTextil) {
    return { materialAcabado: 'TEXTIL', marca: ocrTextil[1] };
  }

  return { materialAcabado: '', marca: upper };
}

/**
 * Parses a header line of format:
 *   "<ESTILO> <COLOR> <ACABADO><MARCA>"
 * Examples:
 *   "LIBETY GRIS TEXTILOCMI" -> estilo: LIBETY, color: GRIS, materialAcabado: TEXTIL, marca: OCMI
 *   "221750 BLANCO TEXTILCHATRE" -> estilo: 221750, color: BLANCO, materialAcabado: TEXTIL, marca: CHATRE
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
  const cleanLine = normalizeUpper(line).replace(/[|•·]+/g, ' ').replace(/\s+/g, ' ').trim();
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

  // Match known multi-word or single-word colors at the start or inside restTokens
  const sortedColors = [...KNOWN_COLORS].sort((a, b) => b.length - a.length);
  for (const color of sortedColors) {
    const colorRegex = new RegExp(`^${color.replace(/\s+/g, '\\s+')}(?:\\s+(.*))?$`);
    const match = restJoined.match(colorRegex);
    if (match) {
      const tail = (match[1] ?? '').trim();
      if (!tail) {
        return { estilo, color, materialAcabado: '', marca: '' };
      }
      const tailTokens = tail.split(' ');
      if (tailTokens.length >= 2) {
        // Could be "TEXTIL OCMI" separated by space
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

  // Fallback if color wasn't in KNOWN_COLORS:
  // assume token[1] is color, token[2..] is acabado+marca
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
  // Match prices like $1999.0, $1,999.00, $ 599, MXN 899.00
  const dollarMatches = [...text.matchAll(/\$\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{2,6})(?:\.([0-9]{1,2}))?/g)];
  if (dollarMatches.length > 0) {
    const m = dollarMatches[0];
    const whole = m[1].replace(/,/g, '');
    const dec = m[2] ? `.${m[2]}` : '';
    const parsed = Math.round(Number(`${whole}${dec}`));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }

  // Fallback: line starting with PRECIO or PVP
  const labelMatch = text.match(/(?:PRECIO|P\.?V\.?P\.?|VENTA)\s*:?\s*\$?\s*([0-9]{2,6})(?:\.[0-9]{1,2})?/i);
  if (labelMatch) {
    const parsed = Math.round(Number(labelMatch[1]));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }

  return null;
}

export function extractSize(text: string): string {
  const upper = normalizeUpper(text);

  // 1. Explicit TALLA / SIZE label
  const explicitMatch = upper.match(
    /(?:TALLA|TALL|SIZE|SZ|T\s*:)\s*:?\s*(UNITALLA|TALLA\s+UNICA|UNICA|EEG|XXL|2XL|3XL|4XL|E\.?G\.?|X\.?L\.?|CH|M|G|L|S|XS|[0-9]{1,2}(?:\.[05])?)/,
  );
  if (explicitMatch) {
    const raw = explicitMatch[1].trim();
    return /[A-Z]/.test(raw) ? raw.replace(/\./g, '') : raw;
  }

  // 2. Standalone letter sizes on their own line or clear boundary
  const lines = upper.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (/^(UNITALLA|TALLA UNICA|UNICA|EEG|XXL|2XL|3XL|4XL|EG|XL|CH|XS|M|G|S|L)$/.test(line)) {
      return line;
    }
  }

  // 3. Standalone numeric size line (e.g. "40.0", "48", "28.5") avoiding prices ($) and 4+ digit style codes
  for (const line of lines) {
    if (line.includes('$')) continue;
    const numMatch = line.match(/^([0-9]{1,2}(?:\.[05])?)$/);
    if (numMatch) {
      const val = Number(numMatch[1]);
      if (val >= 0 && val <= 60) {
        return numMatch[1];
      }
    }
  }

  // 4. Inline token matching letter size or decimal size like 40.0, 24.5
  const decMatch = upper.match(/(?:^|\s)([1-5]?[0-9]\.[05])(?:\s|$)/);
  if (decMatch && !upper.includes(`$${decMatch[1]}`)) {
    return decMatch[1];
  }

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
    if (line.includes('$')) continue;
    // Match short alphanumeric rack/box/handwritten codes like C2, C1, B3, A12, CAJA 2, E1
    const shortNote = line.match(/^([A-Z]{1,3}\s?-?\s?[0-9]{1,3}|CAJA\s*[0-9]+|ESTANTE\s*[A-Z0-9]+)$/);
    if (shortNote && !/^(CH|EG|XL|XS|XXL)$/.test(shortNote[1])) {
      notes.push(shortNote[1].replace(/\s+/g, ''));
    }
  }
  return notes.join(' | ');
}

export function parseTagText(rawText: string, settings: AppSettings): ParsedTagData {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => normalizeUpper(l))
    .filter(Boolean);

  const confidenceNotes: string[] = [];

  // Find best candidate for top line "<ESTILO> <COLOR> <ACABADO><MARCA>"
  let topLine = '';
  let bestTopScore = -1;

  for (const line of lines) {
    if (line.startsWith('$')) continue;
    const tokens = line.split(' ').filter(Boolean);
    if (tokens.length < 2) continue;

    let score = tokens.length;
    const hasKnownColor = KNOWN_COLORS.some((c) => line.includes(` ${c}`) || line.endsWith(c));
    const hasKnownMaterial = settings.knownMaterials.some((m) => line.includes(normalizeUpper(m)));
    const hasKnownBrand = settings.knownBrands.some((b) => line.includes(normalizeUpper(b)));

    if (hasKnownColor) score += 5;
    if (hasKnownMaterial) score += 4;
    if (hasKnownBrand) score += 4;
    if (score > bestTopScore) {
      bestTopScore = score;
      topLine = line;
    }
  }

  if (!topLine && lines.length > 0) {
    topLine = lines.find((l) => !l.startsWith('$')) ?? lines[0];
  }

  const topParsed = parseTopTagLine(topLine, settings);
  const precioVenta = extractPrice(rawText);
  const rawSize = extractSize(rawText);
  const observaciones = extractHandwrittenNotes(lines, topLine);

  // Detect sublinea hint anywhere in text
  const upperAll = normalizeUpper(rawText);
  const sublineaHint =
    settings.knownSublineas.find((sub) => new RegExp(`\\b${normalizeUpper(sub)}\\b`).test(upperAll)) ?? '';

  if (!topParsed.estilo) confidenceNotes.push('No se detectó Estilo con claridad');
  if (!topParsed.color) confidenceNotes.push('No se detectó Color con claridad');
  if (!rawSize) confidenceNotes.push('No se detectó Talla');
  if (precioVenta === null) confidenceNotes.push('No se detectó Precio');

  return {
    rawText,
    estilo: topParsed.estilo,
    color: topParsed.color,
    materialAcabado: topParsed.materialAcabado,
    marca: topParsed.marca,
    rawSize,
    precioVenta,
    observaciones,
    sublineaHint,
    confidenceNotes,
  };
}
