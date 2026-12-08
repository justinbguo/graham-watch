const VERBS = [
  'refinished',
  'refinishing',
  'refinish',
  'repainted',
  'repainting',
  'repaint',
  'reprinted',
  'reprinting',
  'reprint',
  'restored',
  'restoring',
  'restore',
  'relumed',
  'relume',
] as const;

const VERB = new Set<string>(VERBS);

const RESTORE = new Set(['restored', 'restoring', 'restore']);

const REDIAL = new Set(['redial', 'redials', 'redialed', 'redialled', 'redialing']);

const REDIAL_PAIR = new Set(['re dial', 're dialed', 're dialled']);

const ALTER_PAIR = new Set(['re lumed', 're lume']);

const DIAL = new Set(['dial', 'dials']);

const COMPETING = new Set(['case', 'bracelet', 'bezel', 'lug', 'lugs', 'crystal']);

const HAND = new Set(['hand', 'hands']);

const RESTORE_BLOCK = new Set(['condition', 'with', 'case', 'bracelet', 'bezel', 'movement']);

const NEGATIVE = new Set(['not', 'never', 'no', 'without', 'nor', 'untouched', 'cannot', 'nothing', 'would']);

const NEGATIVE_PAIR = new Set([
  'no evidence',
  'no signs',
  'free from',
  'rather than',
  'did not',
  'has not',
  'have not',
  'was not',
  'were not',
  'not been',
]);

function sentences(value: string): string[] {
  return value.split(/[.!?\n]+/);
}

function tokensOf(sentence: string): string[] {
  return sentence
    .toLowerCase()
    .replace(/[-/]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((token) => token.length > 0);
}

function negated(tokens: string[], at: number): boolean {
  const previous = at > 0 ? tokens[at - 1] : '';
  if (previous === 'non' || previous === 'un') return true;
  const window = tokens.slice(Math.max(0, at - 8), at);
  if (window.some((token) => NEGATIVE.has(token))) return true;
  for (let index = 0; index < window.length - 1; index++) {
    if (NEGATIVE_PAIR.has(`${window[index]} ${window[index + 1]}`)) return true;
  }
  return false;
}

function competes(token: string): boolean {
  return COMPETING.has(token) || HAND.has(token);
}

function attachedDial(tokens: string[], verbAt: number, verbLength: number): boolean {
  const before = tokens.slice(Math.max(0, verbAt - 12), verbAt);
  const afterStart = verbAt + verbLength;
  const after = tokens.slice(afterStart, afterStart + 6);
  if (before.some((token) => DIAL.has(token))) return true;
  if (before.some((token) => competes(token))) return false;

  let dialAt = -1;
  let otherAt = -1;
  for (let index = 0; index < after.length; index++) {
    if (dialAt < 0 && DIAL.has(after[index])) dialAt = index;
    if (otherAt < 0 && competes(after[index])) otherAt = index;
  }
  if (dialAt < 0) return false;
  if (otherAt >= 0 && otherAt < dialAt) return false;
  const verb = tokens.slice(verbAt, verbAt + verbLength).join(' ');
  if (RESTORE.has(verb) && tokens.slice(afterStart, afterStart + dialAt).some((token) => RESTORE_BLOCK.has(token))) {
    return false;
  }
  return true;
}

function sentenceHolds(sentence: string): boolean {
  const tokens = tokensOf(sentence);
  for (let index = 0; index < tokens.length; index++) {
    const pair = index + 1 < tokens.length ? `${tokens[index]} ${tokens[index + 1]}` : '';
    if (ALTER_PAIR.has(pair)) {
      if (!negated(tokens, index) && attachedDial(tokens, index, 2)) return true;
      continue;
    }
    if (REDIAL_PAIR.has(pair)) {
      if (!negated(tokens, index)) return true;
      continue;
    }
    if ((pair === 'service dial' || pair === 'service dials') && !negated(tokens, index)) return true;
    if (REDIAL.has(tokens[index]) && !negated(tokens, index)) return true;
    if (VERB.has(tokens[index]) && !negated(tokens, index) && attachedDial(tokens, index, 1)) return true;
  }
  return false;
}

const JA_REFINISH = ['文字盤再生', '再塗装', 'リダン'] as const;

function japaneseRefinished(value: string): boolean {
  for (const phrase of JA_REFINISH) {
    let from = 0;
    while (from < value.length) {
      const at = value.indexOf(phrase, from);
      if (at < 0) break;
      const before = value.slice(Math.max(0, at - 6), at);
      const after = value.slice(at + phrase.length, at + phrase.length + 12);
      const negated =
        before.includes('未') ||
        before.includes('非') ||
        /^(?:ではない|していない|しません|無し|なし)/.test(after);
      if (!negated) return true;
      from = at + phrase.length;
    }
  }
  return false;
}

export function refinishedDialHold({ title, text }: { title: string; text: string }): boolean {
  if (japaneseRefinished(`${title}\n${text}`)) return true;
  return sentences(title).some(sentenceHolds) || sentences(text).some(sentenceHolds);
}
