import { assertEquals } from 'jsr:@std/assert@1';

import { adapterItems } from './catalog.ts';
import { caseWidthMm } from './caseWidth.ts';
import { refinishedDialHold } from './dial.ts';
import bulovaHtml from './fixtures/uhreneder/bulova.html' with { type: 'text' };
import eberhardHtml from './fixtures/uhreneder/eberhard.html' with { type: 'text' };
import listHtml from './fixtures/uhreneder/list.html' with { type: 'text' };
import patekHtml from './fixtures/uhreneder/patek5140.html' with { type: 'text' };
import robotsTxt from './fixtures/uhreneder/robots.txt' with { type: 'text' };
import tophatHtml from './fixtures/uhreneder/tophat.html' with { type: 'text' };
import type { TextResponse } from './source.ts';
import { ederYear, fetchEderItems, parseEderItem, parseEderListing } from './uhreneder.ts';

const ORIGIN = 'https://www.uhreneder.de';
const LIST = `${ORIGIN}/en/watches/ue-wristwatches.php`;
const EBERHARD = `${ORIGIN}/en/wristwatches/vintage-sonstige/eberhard-extra-forte-swiss`;
const TOPHAT = `${ORIGIN}/en/wristwatches/vintage-patek-philippe/patek-philippe-top-hat`;
const BULOVA = `${ORIGIN}/en/wristwatches/vintage-sonstige/bulova-accutron-stahl-6596bul`;
const PATEK = `${ORIGIN}/en/wristwatches/vintage-patek-philippe/patek-philippe-ref-5140`;

function pause(): Promise<void> {
  return Promise.resolve();
}

function respond(body: string, status = 200): TextResponse {
  return { status, body };
}

Deno.test('the saved wristwatch list is one page of cards', () => {
  const cards = parseEderListing(listHtml, LIST);
  assertEquals(cards?.length, 374);
  assertEquals(cards?.[0], {
    url: PATEK,
    title: 'Patek Philippe Ref. 5140',
    yearLine: 'Swiss 2018',
    sizeLine: 'Platinum, 37mm',
    priceEuros: 86500,
    status: 'sale',
    rolex: false,
  });
  const eberhard = cards?.find((card) => card.url === EBERHARD);
  assertEquals(eberhard?.yearLine, "Swiss 50's");
  assertEquals(ederYear(eberhard?.yearLine ?? ''), { year: 1950, decade: true });
  assertEquals(cards?.filter((card) => card.rolex).length, 99);
  assertEquals(cards?.filter((card) => !card.rolex && card.status === 'sold').length, 2);
  assertEquals(cards?.filter((card) => !card.rolex && card.status === 'hold').length, 6);
  assertEquals(cards?.filter((card) => !card.rolex && card.status === 'unpriced').length, 109);
  assertEquals(cards?.filter((card) => !card.rolex && card.status === 'sale').length, 158);
  assertEquals(parseEderListing('<html></html>', LIST), null);
});

Deno.test('a decade, a circa year, and a comma size come off the detail page', () => {
  const eberhard = parseEderItem(eberhardHtml, EBERHARD);
  assertEquals(eberhard?.forSale, true);
  assertEquals(eberhard?.nr, '2422');
  assertEquals(eberhard?.year, 1950);
  assertEquals(eberhard?.decade, true);
  assertEquals(eberhard?.caseSizeMm, 39);
  assertEquals(eberhard?.priceCents, 495_000);
  assertEquals(eberhard?.currency, 'EUR');
  assertEquals(eberhard?.repaintedDial, false);
  assertEquals(eberhard?.text.includes('Year: 1950'), true);
  assertEquals(eberhard?.text.includes('1950s'), true);
  assertEquals(eberhard?.text.includes('Case size: 39mm'), true);
  assertEquals(caseWidthMm(eberhard?.title ?? '', eberhard?.text), 39);
  assertEquals(refinishedDialHold({ title: eberhard?.title ?? '', text: eberhard?.text ?? '' }), false);
  assertEquals(eberhard?.photoUrls.length, 6);
  assertEquals(
    eberhard?.photoUrls[0],
    `${ORIGIN}/ue-images/uhren/ue-ue-galerie-eberhard-chronograph-extra-forte-in-rotgold-handaufzug-cal-id5636-959.png`,
  );
  assertEquals(new Set(eberhard?.photoUrls).size, eberhard?.photoUrls.length);
  assertEquals(eberhard?.photoUrls.every((url) => url.startsWith(`${ORIGIN}/ue-images/uhren/ue-ue-galerie`)), true);

  const bulova = parseEderItem(bulovaHtml, BULOVA);
  assertEquals(bulova?.year, 1960);
  assertEquals(bulova?.decade, true);
  assertEquals(bulova?.caseSizeMm, 35.5);
  assertEquals(bulova?.priceCents, 158_000);
  assertEquals(bulova?.currency, 'EUR');
  assertEquals(bulova?.text.includes('Case size: 35.5mm'), true);
  assertEquals(caseWidthMm(bulova?.title ?? '', bulova?.text), 35.5);
  assertEquals((bulova?.photoUrls.length ?? 0) >= 3, true);

  const tophat = parseEderItem(tophatHtml, TOPHAT);
  assertEquals(tophat?.year, 1943);
  assertEquals(tophat?.decade, false);
  assertEquals(tophat?.caseSizeMm, 25);
  assertEquals(tophat?.text.includes('Case size: 38x25mm'), true);
  assertEquals(tophat?.text.includes('Year: 1943'), true);
  assertEquals(tophat?.priceCents, 1_180_000);
  assertEquals(tophat?.nr, '2878');
  assertEquals(tophat?.title.includes('Cinesino'), true);
  assertEquals(tophat?.repaintedDial, true);
  assertEquals(refinishedDialHold({ title: tophat?.title ?? '', text: tophat?.text ?? '' }), true);
  assertEquals((tophat?.photoUrls.length ?? 0) >= 3, true);

  const gradeOnly = tophatHtml.replace('Dial: 2 ( probably aufgefrischt/repainted)', 'Dial: 2');
  const graded = parseEderItem(gradeOnly, TOPHAT);
  assertEquals(graded?.repaintedDial, true);
  assertEquals(graded?.text.includes('repainted dial'), true);
  assertEquals(refinishedDialHold({ title: graded?.title ?? '', text: graded?.text ?? '' }), true);

  const patek = parseEderItem(patekHtml, PATEK);
  assertEquals(patek?.nr, '3177');
  assertEquals(patek?.year, 2018);
  assertEquals(patek?.decade, false);
  assertEquals(patek?.caseSizeMm, 37);
  assertEquals(patek?.priceCents, 8_650_000);
  assertEquals(patek?.photoUrls.length, 0);
  assertEquals(patek?.repaintedDial, false);
});

Deno.test('odd year lines from the list still yield a year', () => {
  assertEquals(ederYear('Swiss ca. 1943'), { year: 1943, decade: false });
  assertEquals(ederYear("Swiss early 40's"), { year: 1940, decade: true });
  assertEquals(ederYear('Swiss 50'), { year: 1950, decade: true });
  assertEquals(ederYear('Swiss 1963/64'), { year: 1963, decade: false });
  assertEquals(ederYear('Swissn1978'), { year: 1978, decade: false });
  assertEquals(ederYear('Swiss III.Q.1971'), { year: 1971, decade: false });
  assertEquals(ederYear('Siss ca. 1942'), { year: 1942, decade: false });
});

Deno.test('the walker reads priced cards and does not fetch Rolex, sold, or unpriced ones', async () => {
  const cards = parseEderListing(listHtml, LIST) ?? [];
  const seen: string[] = [];
  const read = await fetchEderItems(`${ORIGIN}/`, 10_000, 3, {
    pause,
    budgetMs: 60_000,
    fetchText: (url) => {
      seen.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/en/watches/ue-wristwatches.php') return Promise.resolve(respond(listHtml));
      if (url.pathname.endsWith('/eberhard-extra-forte-swiss')) return Promise.resolve(respond(eberhardHtml));
      if (url.pathname.endsWith('/patek-philippe-top-hat')) return Promise.resolve(respond(tophatHtml));
      if (url.pathname.endsWith('/bulova-accutron-stahl-6596bul')) return Promise.resolve(respond(bulovaHtml));
      if (url.pathname.endsWith('/patek-philippe-ref-5140')) return Promise.resolve(respond(patekHtml));
      return Promise.resolve(respond(eberhardHtml));
    },
  });
  assertEquals(read?.complete, true);
  assertEquals(read?.nextPage, undefined);
  assertEquals(read?.items.length, 157);
  assertEquals(read?.skipped.filter((row) => row.sourceUrl === PATEK).map((row) => row.reason), [
    '0 photograph(s), under the 3 a catalogue row needs',
  ]);
  assertEquals(read?.items.every((item) => item.currency === 'EUR' && item.priceCents != null && item.priceCents > 0), true);
  assertEquals(read?.items.every((item) => item.externalId.startsWith('uhreneder:')), true);
  assertEquals(read?.items.every((item) => item.photoUrls.length >= 3), true);
  assertEquals(seen.some((path) => path.includes('/vintage-rolex/')), false);
  const sold = cards.find((card) => card.status === 'sold');
  assertEquals(sold == null || seen.includes(new URL(sold.url).pathname), false);
  const bare = cards.find((card) => card.status === 'unpriced' && !card.rolex);
  assertEquals(bare == null || seen.includes(new URL(bare.url).pathname), false);
  assertEquals(read?.skipped.filter((row) => row.reason === 'rolex').length, 99);
  assertEquals(read?.items.find((item) => item.externalId === 'uhreneder:2422')?.priceCents, 495_000);
  assertEquals(read?.items.find((item) => item.externalId === 'uhreneder:2878')?.text.includes('repainted dial'), true);
  assertEquals(read?.skipped.some((row) => row.sourceUrl === PATEK), true);
});

Deno.test('a list that did not parse is not a complete read', async () => {
  const missed = await fetchEderItems(ORIGIN, 5, 1, {
    pause,
    budgetMs: 60_000,
    fetchText: (url) => {
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      return Promise.resolve(respond('<html>closed</html>'));
    },
  });
  assertEquals(missed?.recognized, true);
  assertEquals(missed?.complete, false);
  assertEquals(missed?.items.length, 0);

  const down = await fetchEderItems(ORIGIN, 5, 1, {
    pause,
    budgetMs: 60_000,
    fetchText: (url) => {
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      return Promise.resolve(respond('nope', 500));
    },
  });
  assertEquals(down?.complete, false);
});

Deno.test('Uhren Eder claims uhreneder.de before Shopify', async () => {
  const calls: string[] = [];
  const read = await adapterItems(`${ORIGIN}/`, 5, 1, {
    pause,
    budgetMs: 60_000,
    maxPages: 1,
    fetchText: (url) => {
      calls.push(url.pathname);
      if (url.pathname === '/robots.txt') return Promise.resolve(respond(robotsTxt));
      if (url.pathname === '/en/watches/ue-wristwatches.php') return Promise.resolve(respond(listHtml));
      if (url.pathname.endsWith('/patek-philippe-ref-5140')) return Promise.resolve(respond(patekHtml));
      return Promise.resolve(respond('', 404));
    },
  });
  assertEquals(read?.provider, 'uhreneder');
  assertEquals(read?.complete, false);
  assertEquals(read?.nextPage, 2);
  assertEquals(calls.includes('/products.json'), false);
  assertEquals(calls.includes('/en/watches/ue-wristwatches.php'), true);
  assertEquals(calls.some((path) => path.includes('/vintage-rolex/')), false);
  let called = 0;
  const other = await fetchEderItems('https://example.com', 5, 1, {
    pause,
    fetchText: () => {
      called += 1;
      return Promise.resolve(respond(''));
    },
  });
  assertEquals(other, null);
  assertEquals(called, 0);
});
