import assert from 'node:assert/strict';
import test from 'node:test';

import {
  cardTextWidth,
  catalogueToday,
  dayLabel,
  dedupeWatches,
  feedColumns,
  feedRows,
  catalogueRefreshLabel,
  msUntilNextCatalogueDay,
  msUntilRefreshLabelChange,
  photoFrameSize,
  photoSize,
} from './rows.ts';

const today = '2026-12-09';

function on(day: string, id: string) {
  return { id, day };
}

test('the catalogue day is the Pacific date, wherever the viewer is', () => {
  assert.equal(catalogueToday(new Date('2026-12-10T07:59:00Z')), '2026-12-09');
  assert.equal(catalogueToday(new Date('2026-12-10T08:00:00Z')), '2026-12-10');
  assert.equal(catalogueToday(new Date('2026-07-01T06:59:00Z')), '2026-06-30');
});

test('a day is named Today, Yesterday, then its weekday and date', () => {
  assert.equal(dayLabel('2026-12-09', today), 'Today (Dec 9)');
  assert.equal(dayLabel('2026-12-08', today), 'Yesterday (Dec 8)');
  assert.equal(dayLabel('2026-12-07', today), 'Monday, Dec 7');
  assert.equal(dayLabel('2025-12-31', today), 'Wednesday, Dec 31, 2025');
  assert.equal(dayLabel('2026-03-08', '2026-03-09'), 'Yesterday (Mar 8)');
  assert.equal(dayLabel('2025-12-31', '2026-01-01'), 'Yesterday (Dec 31, 2025)');
});

test('the refresh line names today, yesterday, or the date once the finish is 30 hours old', () => {
  const morning = new Date('2026-12-14T14:14:00Z');
  assert.equal(
    catalogueRefreshLabel(morning, new Date('2026-12-14T20:00:00Z')),
    'Catalog refreshed today at 6:14 AM PT',
  );
  assert.equal(
    catalogueRefreshLabel(morning, new Date('2026-12-15T18:00:00Z')),
    'Catalog refreshed yesterday at 6:14 AM PT',
  );
  assert.equal(
    catalogueRefreshLabel(morning, new Date('2026-12-15T20:14:00Z')),
    'Catalog refreshed Dec 14 at 6:14 AM PT',
  );
  assert.equal(
    catalogueRefreshLabel(new Date('2026-07-14T13:14:00Z'), new Date('2026-07-14T20:00:00Z')),
    'Catalog refreshed today at 6:14 AM PT',
  );
  assert.equal(
    catalogueRefreshLabel(new Date('2025-12-14T14:14:00Z'), new Date('2026-12-14T18:00:00Z')),
    'Catalog refreshed Dec 14, 2025 at 6:14 AM PT',
  );
  assert.equal(catalogueRefreshLabel(null, morning), null);
  assert.equal(catalogueRefreshLabel(new Date(Number.NaN), morning), null);
});

test('the refresh line changes at Pacific midnight, then again 30 hours after the finish', () => {
  const morning = new Date('2026-12-14T14:14:00Z');
  const during = new Date('2026-12-14T16:00:00Z');
  const untilMidnight = msUntilRefreshLabelChange(morning, during);
  assert.equal(untilMidnight, new Date('2026-12-15T08:00:00Z').getTime() - during.getTime());
  assert.equal(
    catalogueRefreshLabel(morning, new Date(during.getTime() + (untilMidnight ?? 0))),
    'Catalog refreshed yesterday at 6:14 AM PT',
  );
  const nextAfternoon = new Date('2026-12-15T18:00:00Z');
  const untilDate = msUntilRefreshLabelChange(morning, nextAfternoon);
  assert.equal(untilDate, new Date('2026-12-15T20:14:00Z').getTime() - nextAfternoon.getTime());
  assert.equal(msUntilRefreshLabelChange(morning, new Date('2026-12-16T18:00:00Z')), null);
  assert.equal(msUntilRefreshLabelChange(null, during), null);
});

test('msUntilNextCatalogueDay hits Pacific midnight across standard and DST days', () => {
  assert.equal(msUntilNextCatalogueDay(new Date('2026-12-10T07:59:30Z')), 30_000);
  assert.equal(msUntilNextCatalogueDay(new Date('2026-03-08T08:00:00Z')), 23 * 3_600_000);
  assert.equal(msUntilNextCatalogueDay(new Date('2026-11-01T07:00:00Z')), 25 * 3_600_000);
});

test('dedupeWatches keeps the first occurrence in order', () => {
  assert.deepEqual(
    dedupeWatches([{ id: 'a' }, { id: 'b' }, { id: 'a' }, { id: 'c' }, { id: 'b' }]),
    [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  );
});

test('watches split into day headings and rows of the column count', () => {
  const watches = [on('2026-12-09', 'a'), on('2026-12-09', 'b'), on('2026-12-09', 'c'), on('2026-12-08', 'd'), on('2026-12-06', 'e')];
  const rows = feedRows(watches, 2, { days: true, today });
  assert.deepEqual(
    rows.map((row) => (row.kind === 'day' ? row.label : row.watches.map((watch) => watch.id).join(''))),
    ['Today (Dec 9)', 'ab', 'c', 'Yesterday (Dec 8)', 'd', 'Sunday, Dec 6', 'e'],
  );
  assert.deepEqual(
    rows.filter((row) => row.kind === 'day').map((row) => row.isFirst),
    [true, false, false],
  );
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
});

test('the first day heading is marked first even when today has no watches yet', () => {
  const watches = [on('2026-12-08', 'a'), on('2026-12-07', 'b')];
  const rows = feedRows(watches, 2, { days: true, today });
  assert.deepEqual(
    rows.filter((row) => row.kind === 'day').map((row) => ({ label: row.label, isFirst: row.isFirst })),
    [
      { label: 'Yesterday (Dec 8)', isFirst: true },
      { label: 'Monday, Dec 7', isFirst: false },
    ],
  );
});

test('without days the rows run straight through', () => {
  const watches = [on('2026-12-09', 'a'), on('2026-12-08', 'b'), on('2026-12-07', 'c')];
  const rows = feedRows(watches, 2, { days: false, today });
  assert.deepEqual(
    rows.map((row) => row.kind),
    ['cards', 'cards'],
  );
});

test('four across from 1024, three from 768, two below', () => {
  const breakpoints = { fourAcross: 1024, threeAcross: 768 };
  assert.equal(feedColumns(1440, breakpoints), 4);
  assert.equal(feedColumns(1024, breakpoints), 4);
  assert.equal(feedColumns(1000, breakpoints), 3);
  assert.equal(feedColumns(768, breakpoints), 3);
  assert.equal(feedColumns(390, breakpoints), 2);
});

test('a photo keeps its own shape; only a very tall one is held to twice the card width', () => {
  const tallest = 1 / 2;
  assert.deepEqual(photoSize(300, 960 / 1280, tallest), { width: 300, height: 400 });
  assert.deepEqual(photoSize(300, 240 / 180, tallest), { width: 300, height: 225 });
  assert.deepEqual(photoSize(300, 1 / 4, tallest), { width: 150, height: 600 });
  assert.deepEqual(photoSize(300, 6, tallest), { width: 300, height: 50 });
});

test('a very short photo gets a taller frame without cropping the image', () => {
  const shortest = 4 / 3;
  assert.deepEqual(photoFrameSize(300, { width: 300, height: 400 }, shortest), { width: 300, height: 400 });
  assert.deepEqual(photoFrameSize(300, { width: 300, height: 150 }, shortest), { width: 300, height: 225 });
});

test('the text is as wide as the photo, but never narrower than its floor or wider than the slot', () => {
  assert.equal(cardTextWidth(300, 300, 0.6), 300);
  assert.equal(cardTextWidth(300, 220, 0.6), 220);
  assert.equal(cardTextWidth(300, 100, 0.6), 180);
  assert.equal(cardTextWidth(300, 400, 0.6), 300);
});
