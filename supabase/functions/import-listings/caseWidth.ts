const DISTRACTOR =
  /\d+(?:\.\d+)?\s*mm\s*(?:strap|lugs?|lug[\s-]*to[\s-]*lug|thick(?:ness)?)|(?:strap|lugs?|lug[\s-]*to[\s-]*lug|thick(?:ness)?)\s*(?:width\s*)?(?:of\s+|is\s+|at\s+|:\s*)?\d+(?:\.\d+)?\s*mm/gi;

const CALIBER = /\d+(?:\.\d+)?\s*mm\s+cal(?:iber\b|ibre\b|\.)/gi;

const PAIR = /(\d+(?:\.\d+)?)\s*(?:mm)?\s*[x×]\s*(\d+(?:\.\d+)?)\s*mm/i;
const SINGLE = /(\d+(?:\.\d+)?)\s*mm/i;
const LABELED =
  /case\s*size\s*:?\s*(\d+(?:\.\d+)?(?:\s*mm)?\s*[x×]\s*\d+(?:\.\d+)?\s*mm|\d+(?:\.\d+)?\s*mm)/i;

export function caseMeasurementMm(raw: string): number | null {
  const pair = raw.match(PAIR);
  const single = raw.match(SINGLE);
  if (pair && (pair.index ?? 0) <= (single?.index ?? Number.POSITIVE_INFINITY)) {
    const width = Math.min(Number(pair[1]), Number(pair[2]));
    return Number.isFinite(width) ? width : null;
  }
  if (!single) return null;
  const width = Number(single[1]);
  return Number.isFinite(width) ? width : null;
}

export function caseWidthMm(title: string, text?: string | null): number | null {
  const normalized = `${title}\n${text ?? ''}`.replace(/(\d),(\d)(?=\s*(?:mm|[x×]))/gi, '$1.$2');
  const labeled = normalized.match(LABELED);
  if (labeled) {
    const width = caseMeasurementMm(labeled[1]);
    if (width != null) return width;
  }
  return caseMeasurementMm(normalized.replace(CALIBER, ' ').replace(DISTRACTOR, ' '));
}
