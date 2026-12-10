export function catalogueClaimDecision(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { action: 'invalid', message: 'Claim response was empty.' };
  }
  const { run, pacific_night: pacificNight, reason } = body;
  if (
    typeof run !== 'boolean' ||
    typeof pacificNight !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(pacificNight) ||
    typeof reason !== 'string' ||
    reason === ''
  ) {
    return { action: 'invalid', message: 'Claim response was missing run, pacific_night, or reason.' };
  }
  if (!run) return { action: 'skip', pacificNight, reason };
  return { action: 'run', pacificNight, reason };
}
