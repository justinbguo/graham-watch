const DISTRACTOR =
  /\d+(?:\.\d+)?\s*mm\s*(?:strap|lugs?|lug[\s-]*to[\s-]*lug|thick(?:ness)?)|(?:strap|lugs?|lug[\s-]*to[\s-]*lug|thick(?:ness)?)\s*(?:width\s*)?(?:of\s+|is\s+|at\s+|:\s*)?\d+(?:\.\d+)?\s*mm/gi;

const WIDTH =
  /(\d+(?:\.\d+)?)\s*(?:mm)?\s*[x×]\s*\d+(?:\.\d+)?\s*mm|(\d+(?:\.\d+)?)\s*mm/i;

export function caseWidthMm(title: string, text?: string | null): number | null {
  const normalized = `${title}\n${text ?? ''}`.replace(/(\d),(\d)(?=\s*(?:mm|[x×]))/gi, '$1.$2');
  const cleaned = normalized.replace(DISTRACTOR, ' ');
  const match = WIDTH.exec(cleaned);
  if (!match) return null;
  const width = Number(match[1] ?? match[2]);
  return Number.isFinite(width) ? width : null;
}
