import assert from 'node:assert/strict';
import test from 'node:test';

import { cardTextWidth, catalogueToday, dayLabel, feedColumns, feedRows, photoSize } from './rows.ts';

const today = '2026-12-09';

function on(day: string, id: string, dealerId = 'north', dealerName: string | null = 'North Bench') {
  return { id, day, dealerId, dealerName };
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
  const rows = feedRows(watches, 2, { days: true, shops: false, today });
  assert.deepEqual(
    rows.map((row) => (row.kind === 'day' ? row.label : row.watches.map((watch) => watch.id).join(''))),
    ['Today', 'ab', 'c', 'Yesterday', 'd', 'Sunday, Dec 6', 'e'],
  );
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
});

test('without days the rows run straight through', () => {
  const watches = [on('2026-12-09', 'a'), on('2026-12-08', 'b'), on('2026-12-07', 'c')];
  const rows = feedRows(watches, 2, { days: false, shops: false, today });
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

test('inside a day each shop gets its own heading and its own rows', () => {
  const watches = [
    on('2026-12-09', 'a', 'north', 'North Bench'),
    on('2026-12-09', 'b', 'north', 'North Bench'),
    on('2026-12-09', 'c', 'east', 'East Bench'),
    on('2026-12-08', 'd', 'east', 'East Bench'),
  ];
  const rows = feedRows(watches, 4, { days: true, shops: true, today });
  assert.deepEqual(
    rows.map((row) => (row.kind === 'cards' ? row.watches.map((watch) => watch.id).join('') : `${row.kind}:${row.label}`)),
    ['day:Today', 'shop:North Bench', 'ab', 'shop:East Bench', 'c', 'day:Yesterday', 'shop:East Bench', 'd'],
  );
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
});

test('a shop with no name still splits the rows but gets no heading', () => {
  const watches = [on('2026-12-09', 'a', 'north', null), on('2026-12-09', 'b', 'east', null)];
  const rows = feedRows(watches, 4, { days: true, shops: true, today });
  assert.deepEqual(
    rows.map((row) => row.kind),
    ['day', 'cards', 'cards'],
  );
});

test('a photo keeps its own shape; only a very tall one is held to twice the card width', () => {
  const tallest = 1 / 2;
  assert.deepEqual(photoSize(300, 960 / 1280, tallest), { width: 300, height: 400 });
  assert.deepEqual(photoSize(300, 240 / 180, tallest), { width: 300, height: 225 });
  assert.deepEqual(photoSize(300, 1 / 4, tallest), { width: 150, height: 600 });
  assert.deepEqual(photoSize(300, 6, tallest), { width: 300, height: 50 });
});

test('the text is as wide as the photo, but never narrower than its floor or wider than the slot', () => {
  assert.equal(cardTextWidth(300, 300, 0.6), 300);
  assert.equal(cardTextWidth(300, 220, 0.6), 220);
  assert.equal(cardTextWidth(300, 100, 0.6), 180);
  assert.equal(cardTextWidth(300, 400, 0.6), 300);
});

test('a closed shop keeps its heading and drops its rows', () => {
  const watches = [
    on('2026-12-09', 'a', 'north', 'North Bench'),
    on('2026-12-09', 'b', 'north', 'North Bench'),
    on('2026-12-09', 'c', 'east', 'East Bench'),
  ];
  const closed = new Set(['shop:2026-12-09:north']);
  const rows = feedRows(watches, 4, { days: true, shops: true, today, closed });
  assert.deepEqual(
    rows.map((row) => row.key),
    ['day:2026-12-09', 'shop:2026-12-09:north', 'shop:2026-12-09:east', 'c'],
  );
  const north = rows.find((row) => row.key === 'shop:2026-12-09:north');
  assert.equal(north?.kind === 'shop' && north.open, false);
});
