const HOSTED_REF = 'hbxgxtbtefpyutyqafoi';

export function cardBackfillRefusal(url: string, flags: { write: boolean; hosted: boolean }): string | null {
  if (!flags.write) return null;
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return 'The Supabase URL is not a URL.';
  }
  const local = host === '127.0.0.1' || host === 'localhost';
  if (local && !url.includes(HOSTED_REF)) return null;
  if (flags.hosted) return null;
  if (url.includes(HOSTED_REF)) {
    return 'Refusing to write card photos on the hosted project. Pass --hosted only after that run is approved.';
  }
  return 'Refusing to write card photos off localhost. Pass --hosted for a project that was approved.';
}
