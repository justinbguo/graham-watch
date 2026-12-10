import { quietStreak } from './refresh-health.mjs';

const RESEND_URL = 'https://api.resend.com/emails';
const MAIL_TIMEOUT_MS = 15_000;
const DROP_THRESHOLD_RATIO = 0.5;
const DROP_MIN_PREVIOUS = 10;

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatPacificDate(iso) {
  const date = iso ? new Date(iso) : new Date();
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

function formatPacificTimestamp(iso) {
  const date = iso ? new Date(iso) : new Date();
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function previousSuccessfulRun(runsNewestFirst, includesCurrentRun) {
  const list = Array.isArray(runsNewestFirst) ? runsNewestFirst : [];
  const start = includesCurrentRun ? 1 : 0;
  for (let i = start; i < list.length; i += 1) {
    const run = list[i];
    if (run && run.ok && !run.skipped) return run;
  }
  return null;
}

export function evaluateShop(shop, { runsNewestFirst = [], includesCurrentRun = false, photos = null, flags = [] } = {}) {
  const label = shop.name ? `${shop.name} (${shop.website ?? shop.dealerId})` : (shop.website ?? shop.dealerId);
  const error = shop.error ?? shop.publishError ?? null;
  const prev = previousSuccessfulRun(runsNewestFirst, includesCurrentRun);
  const prevFound = prev && typeof prev.found === 'number' ? prev.found : null;
  const found = Number(shop.found ?? 0);
  const delta = prevFound === null ? null : found - prevFound;

  const sharpDrop =
    shop.ok &&
    !error &&
    prevFound !== null &&
    prevFound >= DROP_MIN_PREVIOUS &&
    found < prevFound * (1 - DROP_THRESHOLD_RATIO);

  const checks = [];
  if (shop.skipped) {
    checks.push('not approved (skipped)');
  } else {
    checks.push(shop.complete ? 'read complete' : 'INCOMPLETE read');
    if (sharpDrop) {
      checks.push(`count dropped ${prevFound} -> ${found}`);
    } else if (prevFound !== null) {
      checks.push(`prev ${prevFound}`);
    } else {
      checks.push('no prior baseline');
    }
    const missingPhotos = Number(photos?.missing_photos ?? photos?.missingPhotos ?? 0);
    if (missingPhotos > 0) checks.push(`${missingPhotos} missing photos`);
    const streak = quietStreak(runsNewestFirst);
    if (streak >= 7) checks.push(`quiet ${streak}d`);
  }

  let status = 'OK';
  let rank = 2;
  if (shop.skipped) {
    status = 'SKIPPED';
    rank = 3;
  } else if (!shop.ok || shop.fatal || error) {
    status = 'FAILED';
    rank = 0;
  } else if (!shop.complete || shop.pending > 0 || sharpDrop || flags.length > 0) {
    status = 'WARN';
    rank = 1;
  }

  return {
    label,
    name: shop.name ?? shop.website ?? shop.dealerId,
    website: shop.website ?? null,
    status,
    rank,
    httpStatus: shop.status ?? null,
    found,
    prevFound,
    delta,
    added: Number(shop.added ?? 0),
    changed: Number(shop.changed ?? 0),
    retired: Number(shop.retired ?? 0),
    relisted: Number(shop.relisted ?? 0),
    published: Number(shop.published ?? 0),
    pending: Number(shop.pending ?? 0),
    checks,
    error,
  };
}

function formatDelta(delta) {
  if (delta === null) return '';
  if (delta === 0) return ' (0)';
  return delta > 0 ? ` (+${delta})` : ` (${delta})`;
}

export function buildRefreshEmail({
  results,
  history = new Map(),
  includesCurrentRun = false,
  photos = new Map(),
  flagsByDealer = new Map(),
  notes = [],
  fxStatus = null,
  purgeStatus = null,
  exitCode = 0,
  runUrl = null,
  finishedAt = new Date().toISOString(),
}) {
  const rows = results
    .map((shop) =>
      evaluateShop(shop, {
        runsNewestFirst: history.get(shop.dealerId) ?? [],
        includesCurrentRun,
        photos: photos.get(shop.dealerId) ?? null,
        flags: flagsByDealer.get(shop.dealerId) ?? [],
      })
    )
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));

  const failedCount = rows.filter((r) => r.status === 'FAILED').length;
  const warnCount = rows.filter((r) => r.status === 'WARN').length;
  const okCount = rows.filter((r) => r.status === 'OK').length;
  const totalPublished = rows.reduce((sum, r) => sum + r.published, 0);
  const totalRetired = rows.reduce((sum, r) => sum + r.retired, 0);
  const day = formatPacificDate(finishedAt);

  let headline;
  let subject;
  if (exitCode !== 0 || failedCount > 0) {
    headline = 'FAILED';
    subject = `[Graham] Nightly refresh FAILED — ${failedCount} failed, ${okCount} ok (${day})`;
  } else if (warnCount > 0) {
    headline = 'WARNING';
    subject = `[Graham] Nightly refresh WARNING — ${okCount} ok, ${warnCount} flagged (${day})`;
  } else {
    headline = 'OK';
    subject = `[Graham] Nightly refresh OK — ${rows.length} shops, +${totalPublished} published, -${totalRetired} retired (${day})`;
  }

  const textLines = [
    `Graham Nightly Refresh: ${headline}`,
    `Time: ${formatPacificTimestamp(finishedAt)} PT`,
    `Shops: ${rows.length} total (${okCount} ok, ${warnCount} warn, ${failedCount} failed)`,
    `Changes: +${totalPublished} published, -${totalRetired} retired`,
  ];
  if (fxStatus) textLines.push(`FX rates: ${fxStatus}`);
  if (purgeStatus) textLines.push(`Guest purge: ${purgeStatus}`);
  if (runUrl) textLines.push(`Logs: ${runUrl}`);
  if (notes.length > 0) {
    textLines.push('', 'Notes:');
    for (const note of notes) textLines.push(`- ${note}`);
  }
  textLines.push('', 'Dealers:');
  for (const row of rows) {
    textLines.push(
      `- [${row.status}] ${row.label}: ${row.found}${formatDelta(row.delta)} watches (+${row.added} new, ~${row.changed} chg, -${row.retired} ret, ${row.published} pub${row.pending > 0 ? `, ${row.pending} pending` : ''}) | ${row.checks.join('; ')}${row.error ? ` | ERROR: ${row.error}` : ''}`
    );
  }

  const statusBadge = (status) => {
    const colors = {
      OK: 'background:#e8f5e9;color:#1b5e20;',
      WARN: 'background:#fff8e1;color:#8d6e00;',
      FAILED: 'background:#ffebee;color:#b71c1c;',
      SKIPPED: 'background:#f5f5f5;color:#616161;',
    };
    return `<span style="display:inline-block;padding:2px 6px;border-radius:4px;font-size:12px;font-weight:600;${colors[status] ?? ''}">${status}</span>`;
  };

  const tableRows = rows
    .map(
      (row) => `<tr>
        <td style="padding:8px;border-bottom:1px solid #eee;vertical-align:top;"><strong>${escapeHtml(row.name)}</strong>${row.website ? `<br><span style="font-size:12px;color:#666;">${escapeHtml(row.website)}</span>` : ''}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;vertical-align:top;">${statusBadge(row.status)}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;vertical-align:top;white-space:nowrap;">${row.found}${escapeHtml(formatDelta(row.delta))}<br><span style="font-size:12px;color:#666;">+${row.added} / ~${row.changed} / -${row.retired} / pub ${row.published}${row.pending > 0 ? ` / ${row.pending} left` : ''}</span></td>
        <td style="padding:8px;border-bottom:1px solid #eee;vertical-align:top;font-size:13px;">${escapeHtml(row.checks.join(' · '))}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;vertical-align:top;font-size:13px;color:#b71c1c;">${row.error ? escapeHtml(row.error) : '—'}</td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html>
<body style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#111;line-height:1.4;margin:0;padding:20px;">
  <h2 style="margin:0 0 8px;">Graham Nightly Refresh: ${escapeHtml(headline)}</h2>
  <p style="margin:0 0 16px;color:#444;font-size:14px;">
    ${escapeHtml(formatPacificTimestamp(finishedAt))} PT · ${rows.length} shops (${okCount} ok, ${warnCount} warn, ${failedCount} failed) · +${totalPublished} published, -${totalRetired} retired
    ${fxStatus ? `<br>FX rates: ${escapeHtml(fxStatus)}` : ''}
    ${purgeStatus ? `<br>Guest purge: ${escapeHtml(purgeStatus)}` : ''}
    ${runUrl ? `<br><a href="${escapeHtml(runUrl)}">View full GitHub Actions logs</a>` : ''}
  </p>
  ${notes.length > 0 ? `<p style="padding:10px 12px;background:#fff8e1;border-radius:6px;font-size:13px;">${notes.map(escapeHtml).join('<br>')}</p>` : ''}
  <table style="width:100%;border-collapse:collapse;font-size:14px;">
    <thead>
      <tr style="text-align:left;border-bottom:2px solid #ddd;font-size:12px;color:#555;text-transform:uppercase;">
        <th style="padding:8px;">Dealer</th>
        <th style="padding:8px;">Status</th>
        <th style="padding:8px;">Watches</th>
        <th style="padding:8px;">Correctness</th>
        <th style="padding:8px;">Error</th>
      </tr>
    </thead>
    <tbody>${tableRows}</tbody>
  </table>
</body>
</html>`;

  return { subject, text: textLines.join('\n'), html };
}

export async function sendRefreshEmail({ apiKey, from, to, subject, text, html }) {
  const recipients = String(to)
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (recipients.length === 0) throw new Error('REFRESH_REPORT_TO has no email addresses.');

  const response = await fetch(RESEND_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: recipients,
      subject,
      text,
      html,
    }),
    signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`Resend returned HTTP ${response.status}: ${await response.text()}`);
  }
}
