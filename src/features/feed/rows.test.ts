import assert from 'node:assert/strict';
import test from 'node:test';

import { catalogueToday, dayLabel, feedColumns, feedRows, photoLayout } from './rows.ts';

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
  assert.equal(dayLabel('2026-12-09', today), 'Today');
  assert.equal(dayLabel('2026-12-08', today), 'Yesterday');
  assert.equal(dayLabel('2026-12-07', today), 'Monday, Dec 7');
  assert.equal(dayLabel('2025-12-31', today), 'Wednesday, Dec 31, 2025');
  assert.equal(dayLabel('2026-03-08', '2026-03-09'), 'Yesterday');
});

test('watches split into day headings and rows of the column count', () => {
  const watches = [on('2026-12-09', 'a'), on('2026-12-09', 'b'), on('2026-12-09', 'c'), on('2026-12-08', 'd'), on('2026-12-06', 'e')];
  const rows = feedRows(watches, 2, { days: true, today });
  assert.deepEqual(
    rows.map((row) => (row.kind === 'day' ? row.label : row.watches.map((watch) => watch.id).join(''))),
    ['Today', 'ab', 'c', 'Yesterday', 'd', 'Sunday, Dec 6', 'e'],
  );
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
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

test('a photo fills the card width in its own shape, and only an extreme shape is letterboxed', () => {
  const limits = { tallestAspect: 1 / 2, widestAspect: 3 };
  const portrait = photoLayout(300, 960 / 1280, limits);
  assert.deepEqual(portrait, { frame: { width: 300, height: 400 }, photo: { width: 300, height: 400 } });
  const tiny = photoLayout(300, 240 / 180, limits);
  assert.deepEqual(tiny.photo, { width: 300, height: 225 });
  assert.deepEqual(tiny.frame, tiny.photo);
  assert.deepEqual(photoLayout(300, 1 / 4, limits), {
    frame: { width: 300, height: 600 },
    photo: { width: 150, height: 600 },
  });
  assert.deepEqual(photoLayout(300, 6, limits), {
    frame: { width: 300, height: 100 },
    photo: { width: 300, height: 50 },
  });
});
