import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatDuration, formatPacific } from './time.ts';

test('formatPacific renders Pacific dates, dateTimes, and times', () => {
  assert.equal(formatPacific(null, 'date'), '—');
  assert.equal(formatPacific('not-a-date', 'dateTime'), '—');
  assert.match(formatPacific('2026-12-11T23:05:09Z', 'date'), /Dec 11, 2026/);
  assert.match(formatPacific('2026-12-11T23:05:09Z', 'dateTime'), /Dec 11, 2026.*3:05 PM PST/);
  assert.match(formatPacific('2026-12-11T23:05:09Z', 'time'), /3:05:09 PM/);
});

test('formatDuration formats seconds, minutes, and hours', () => {
  assert.equal(formatDuration(0), '0s');
  assert.equal(formatDuration(12_400), '12s');
  assert.equal(formatDuration(90_000), '1m 30s');
  assert.equal(formatDuration(120_000), '2m');
  assert.equal(formatDuration(3_900_000), '1h 5m');
});
