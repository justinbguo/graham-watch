import assert from 'node:assert/strict';
import test from 'node:test';

import { dayLabel, feedColumns, feedRows, fitPhoto } from './rows.ts';

const now = new Date(2026, 11, 9, 15, 0);

function at(daysAgo: number, hour: number, id: string) {
  const date = new Date(2026, 11, 9 - daysAgo, hour);
  return { id, createdAt: date.toISOString() };
}

test('a day is named Today, Yesterday, then its weekday and date', () => {
  assert.equal(dayLabel(new Date(2026, 11, 9, 0, 5).toISOString(), now), 'Today');
  assert.equal(dayLabel(new Date(2026, 11, 8, 23, 59).toISOString(), now), 'Yesterday');
  assert.equal(dayLabel(new Date(2026, 11, 7, 9).toISOString(), now), 'Monday, December 7');
  assert.equal(dayLabel(new Date(2025, 11, 31, 9).toISOString(), now), 'Wednesday, December 31, 2025');
});

test('watches split into day headings and rows of the column count', () => {
  const watches = [at(0, 14, 'a'), at(0, 12, 'b'), at(0, 9, 'c'), at(1, 20, 'd'), at(3, 8, 'e')];
  const rows = feedRows(watches, 2, { days: true, now });
  assert.deepEqual(
    rows.map((row) => (row.kind === 'day' ? row.label : row.watches.map((watch) => watch.id).join(''))),
    ['Today', 'ab', 'c', 'Yesterday', 'd', 'Sunday, December 6', 'e'],
  );
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
});

test('without days the rows run straight through', () => {
  const watches = [at(0, 14, 'a'), at(1, 12, 'b'), at(2, 9, 'c')];
  const rows = feedRows(watches, 2, { days: false, now });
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

test('a photo fits the frame and is never drawn past its own pixels', () => {
  const frame = { width: 300, height: 375 };
  assert.deepEqual(fitPhoto(frame, { width: 960, height: 1280 }, 2), { width: 281.25, height: 375 });
  assert.deepEqual(fitPhoto(frame, { width: 1600, height: 1067 }, 2), { width: 300, height: 200.0625 });
  assert.deepEqual(fitPhoto(frame, { width: 240, height: 180 }, 1), { width: 240, height: 180 });
  assert.deepEqual(fitPhoto(frame, { width: 240, height: 180 }, 2), { width: 120, height: 90 });
});
