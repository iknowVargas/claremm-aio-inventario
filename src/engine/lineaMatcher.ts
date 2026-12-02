import { SIZE_COLUMNS, type LetterSizeEquivalence, type LineaCandidate, type LineaMatchResult, type LineaRule, type SizeColumn } from '../types/inventory';
import { normalizeUpper, stripAccentsExceptEnie } from './tagParser';

export interface MatchContext {
  rawSize: string;
  sublinea?: string;
  clasificacion?: string;
  departamento?: string;
  marca?: string;
  materialAcabado?: string;
}

export interface ParsedSize {
  kind: 'numeric' | 'letter' | 'empty';
  numericValue?: number;
  letterCode?: string;
  isExtra?: boolean;
  isSingleSizeKeyword?: boolean;
  equivalence?: LetterSizeEquivalence;
}

const SIZE_COLUMN_SET = new Set<string>(SIZE_COLUMNS);

export function parseRawSize(
  rawSize: string,
  letterEquivalences: LetterSizeEquivalence[],
): ParsedSize {
  const clean = stripAccentsExceptEnie(normalizeUpper(rawSize)).replace(/\s+/g, ' ');
  if (!clean) return { kind: 'empty' };

  if (/^(U|UNI|UNITALLA|TALLA UNICA|UNICA)$/.test(clean)) {
    const eq = letterEquivalences.find((l) => l.aliases.includes(clean) || l.letter === 'U');
    return {
      kind: 'letter',
      letterCode: 'U',
      isSingleSizeKeyword: true,
      equivalence: eq,
    };
  }

  // Numeric size e.g. "40", "40.0", "24.5", "0", "3"
  const numMatch = clean.match(/^([0-9]{1,2}(?:\.[05])?)$/);
  if (numMatch) {
    const val = Number(numMatch[1]);
    if (Number.isFinite(val)) {
      return { kind: 'numeric', numericValue: val };
    }
  }

  // Letter size lookup
  const cleanCompact = clean.replace(/\./g, '');
  for (const eq of letterEquivalences) {
    if (eq.letter === cleanCompact || eq.aliases.includes(cleanCompact)) {
      return {
        kind: 'letter',
        letterCode: eq.letter,
        isExtra: Boolean(eq.isExtra),
        equivalence: eq,
      };
    }
  }

  // Fallback unknown text treated as letter/general
  return {
    kind: 'letter',
    letterCode: cleanCompact,
  };
}

export function mapSizeToColumn(
  parsed: ParsedSize,
  rule: LineaRule | null,
): { column: SizeColumn; sizeNote?: string } {
  if (parsed.kind === 'empty') {
    return { column: '1.0' };
  }

  if (parsed.kind === 'letter') {
    if (parsed.isSingleSizeKeyword) {
      return { column: '1.0', sizeNote: 'TALLA UNICA' };
    }
    const target = parsed.equivalence?.targetColumn ?? '1.0';
    if (rule?.isSingleSize || target === '1.0') {
      return {
        column: '1.0',
        sizeNote: parsed.letterCode ? `TALLA ${parsed.letterCode}` : undefined,
      };
    }
    return { column: target };
  }

  // Numeric size
  const val = parsed.numericValue!;
  if (rule?.isSingleSize) {
    return {
      column: '1.0',
      sizeNote: val === 1 ? undefined : `TALLA ${val}`,
    };
  }

  const formatted = val.toFixed(1);
  if (SIZE_COLUMN_SET.has(formatted)) {
    return { column: formatted as SizeColumn };
  }

  // If numeric size (e.g. 4, 6, 44, 48) is valid in AIO corrida but not in the fixed 52-column header matrix
  // Fall back to '1.0' so Total Existencia (=SUM(U:BT)) never drops the piece, and record exact size in Observaciones.
  return {
    column: '1.0',
    sizeNote: `TALLA ${formatted}`,
  };
}

export function isNumericSizeCompatible(size: number, rule: LineaRule): boolean {
  if (rule.isSingleSize) {
    return Math.abs(size - 1) < 1e-6;
  }
  if (size < rule.minSize - 1e-6 || size > rule.maxSize + 1e-6) {
    return false;
  }
  const inc = rule.increment > 0 ? rule.increment : 1;
  const offset = size - rule.minSize;
  const steps = Math.round(offset / inc);
  return Math.abs(offset - steps * inc) < 1e-4;
}

function normalizeMatchToken(s?: string): string {
  return stripAccentsExceptEnie(normalizeUpper(s ?? ''));
}

export function matchLineaAndCorrida(
  context: MatchContext,
  rules: LineaRule[],
  letterEquivalences: LetterSizeEquivalence[],
): LineaMatchResult {
  const parsedSize = parseRawSize(context.rawSize, letterEquivalences);
  const sublinea = normalizeMatchToken(context.sublinea);
  const clasificacion = normalizeMatchToken(context.clasificacion);
  const marca = normalizeMatchToken(context.marca);

  const compatibleCandidates: LineaCandidate[] = [];

  for (const rule of rules) {
    let compatible = false;
    const reasons: string[] = [];

    if (parsedSize.kind === 'empty') {
      compatible = Boolean(rule.isGeneralFallback || rule.isSingleSize);
      if (compatible) reasons.push('Línea general (sin talla específica)');
    } else if (parsedSize.kind === 'letter') {
      compatible = rule.acceptsLetterSizes;
      if (compatible) {
        reasons.push(
          parsedSize.isSingleSizeKeyword
            ? 'Acepta talla única (1.0 al 1.0)'
            : `Acepta talla en letra (${parsedSize.letterCode})`,
        );
      }
    } else if (parsedSize.kind === 'numeric' && parsedSize.numericValue !== undefined) {
      compatible = isNumericSizeCompatible(parsedSize.numericValue, rule);
      if (compatible) {
        reasons.push(
          `Talla ${parsedSize.numericValue} dentro de ${rule.minSize}-${rule.maxSize} (inc ${rule.increment})`,
        );
      }
    }

    if (!compatible) continue;

    let score = rule.priorityWeight ?? 10;

    // 1. Brand match (highest signal, e.g., FOLEY'S -> ROPA DAMA FOLEY´S 2 AL 14)
    if (rule.brandHints.length > 0) {
      if (marca) {
        const matchedBrand = rule.brandHints.some((b) => {
          const nb = normalizeMatchToken(b).replace(/[^A-Z0-9]/g, '');
          const nm = marca.replace(/[^A-Z0-9]/g, '');
          return nb === nm || nm.includes(nb) || nb.includes(nm);
        });
        if (matchedBrand) {
          score += 55;
          reasons.push(`Marca coincide (${marca})`);
        } else if (rule.linea.includes('FOLEY')) {
          score -= 25;
        }
      } else if (rule.linea.includes('FOLEY')) {
        score -= 10;
      }
    }

    // 2. Sublinea match (e.g., CINTURON -> CINTURONES, PANTALON -> PANTALON DAMA / CABALLERO 28 AL 42)
    if (sublinea && rule.sublineaHints.length > 0) {
      const matchedSub = rule.sublineaHints.some((h) => {
        const nh = normalizeMatchToken(h);
        return sublinea === nh || sublinea.includes(nh) || nh.includes(sublinea);
      });
      if (matchedSub) {
        score += 32;
        reasons.push(`Sublínea compatible (${sublinea})`);
      }
    }

    // 3. Clasificacion / Gender match vs conflict
    if (clasificacion) {
      const ruleClas = normalizeMatchToken(rule.clasificacionDefault);
      if (clasificacion === ruleClas) {
        score += 28;
        reasons.push(`Clasificación ${rule.clasificacionDefault}`);
      } else {
        // Explicit gender conflict reduces probability sharply
        const genderWords = ['DAMA', 'CABALLERO', 'NINA', 'NINAS', 'NINO', 'NINOS', 'ACCESORIOS'];
        if (genderWords.includes(clasificacion) && genderWords.includes(ruleClas)) {
          score -= 35;
        }
      }
    }

    // 4. Extra letter size boost for ROPA CABALLERO EXTRA
    if (parsedSize.kind === 'letter' && parsedSize.isExtra && rule.linea.includes('EXTRA')) {
      score += 20;
      reasons.push('Talla extra');
    }

    // 5. Specificity bonus for tighter numeric ranges
    if (parsedSize.kind === 'numeric' && !rule.isSingleSize) {
      const span = Math.max(1, rule.maxSize - rule.minSize);
      score += Math.max(1, Math.round(12 / Math.sqrt(span)));
      if (rule.increment === 2) {
        score += 3;
      }
    }

    const mapped = mapSizeToColumn(parsedSize, rule);
    compatibleCandidates.push({
      rule,
      score,
      reasons,
      mappedSizeColumn: mapped.column,
      sizeNote: mapped.sizeNote,
    });
  }

  compatibleCandidates.sort((a, b) => b.score - a.score);

  if (compatibleCandidates.length === 0) {
    // Fallback to general rule matching clasificacion or ROPA DAMA
    const fallbackRule =
      rules.find(
        (r) =>
          r.isGeneralFallback &&
          (!clasificacion || normalizeMatchToken(r.clasificacionDefault) === clasificacion),
      ) ??
      rules.find((r) => r.linea === 'ROPA DAMA') ??
      rules[0];

    const mapped = mapSizeToColumn(parsedSize, fallbackRule ?? null);
    const fallbackCandidate: LineaCandidate | null = fallbackRule
      ? {
          rule: fallbackRule,
          score: 0,
          reasons: ['Sin coincidencia exacta en corridas; asignada línea general'],
          mappedSizeColumn: mapped.column,
          sizeNote: mapped.sizeNote,
        }
      : null;

    return {
      best: fallbackCandidate,
      candidates: fallbackCandidate ? [fallbackCandidate] : [],
      isAmbiguous: false,
      needsReview: true,
      reviewReason: context.rawSize
        ? `Talla "${context.rawSize}" sin corrida exacta; revisar Línea`
        : 'Sin talla detectada; revisar Línea',
    };
  }

  const top = compatibleCandidates[0];
  const second = compatibleCandidates[1];
  const isAmbiguous =
    compatibleCandidates.length > 1 &&
    second !== undefined &&
    top.score - second.score < 14 &&
    // Don't flag ambiguity if top is an exact single brand/sublinea winner by wide margin
    !(top.rule.brandHints.length > 0 && top.score >= 60 && second.score < 45);

  return {
    best: top,
    candidates: compatibleCandidates.slice(0, 6),
    isAmbiguous,
    needsReview: isAmbiguous,
    reviewReason: isAmbiguous
      ? `Ambigüedad entre ${compatibleCandidates.length} líneas compatibles`
      : undefined,
  };
}
