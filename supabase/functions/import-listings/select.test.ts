import { assertEquals } from 'jsr:@std/assert@1';

import home from './fixtures/select-watch/home.html' with { type: 'text' };
import omega from './fixtures/select-watch/p780.html' with { type: 'text' };
import cartier from './fixtures/select-watch/p783.html' with { type: 'text' };
import quartzOnly from './fixtures/select-watch/quartz-only.html' with { type: 'text' };
import { adapterItems } from './catalog.ts';
import { fetchSelectItems, selectYear, selectYen } from './select.ts';
import type { TextResponse } from './source.ts';
import { quartzHold, undatedHold } from './undated.ts';

const PARTS = `<!doctype html><table><tbody>
<tr><td>Brand</td><td>ROLEX</td></tr>
<tr><td>Model</td><td>24-703-0 Crown</td></tr>
<tr><td>Year</td><td>・・・</td></tr>
<tr><td>Stock No.</td><td>&#35ht-053-703</td></tr>
</tbody></table>
<div class="price"><p>&yen;38,500.-</p></div>
<img src="images/products/257/01.jpg" alt="">`;

function site(pages: Record<string, string>) {
  const calls: string[] = [];
  const pauses: number[] = [];
  const fetchText = async (url: URL): Promise<TextResponse> => {
    calls.push(url.pathname);
    if (url.pathname === '/robots.txt') return { status: 302, body: '' };
    const body = pages[url.pathname];
    if (body == null) return { status: 404, body: '' };
    return { status: 200, body };
  };
  return {
    calls,
    pauses,
    fetchText,
    pause: async (ms: number) => {
      pauses.push(ms);
    },
  };
}

Deno.test('a decade is its first year and a dated year stays specific', () => {
  assertEquals(selectYear('1960年代製'), { year: 1960, decade: true });
  assertEquals(selectYear("1970's"), { year: 1970, decade: true });
  assertEquals(selectYear('1974年'), { year: 1974, decade: false });
  assertEquals(selectYear('・・・'), { year: null, decade: false });
});

Deno.test('a tax-included yen price is the yen amount', () => {
  assertEquals(selectYen('<div class="price"><p>&yen;420,000.-<span>（税込）</span></p></div>'), 420_000);
  assertEquals(
    selectYen('<!-- <div class="price"><p>&yen;1.-</p></div> --><div class="price"><p>¥258,000.-</p></div>'),
    258_000,
  );
});

Deno.test('live cards are fetched and sold, commented, and Rolex cards are not', async () => {
  const io = site({
    '/': home,
    '/p783.html': cartier,
    '/p780.html': omega,
    '/p257.html': PARTS,
  });
  const readResult = await fetchSelectItems('https://select-watch.tokyo/', 20, 1, io);
  assertEquals(readResult?.recognized, true);
  assertEquals(readResult?.complete, true);
  assertEquals(readResult?.nextPage, undefined);
  const paths = io.calls.filter((path) => path.endsWith('.html'));
  assertEquals(paths.includes('/p783.html'), true);
  assertEquals(paths.includes('/p780.html'), true);
  assertEquals(paths.includes('/p257.html'), true);
  assertEquals(paths.includes('/p782.html'), false);
  assertEquals(paths.includes('/p744.html'), false);
  assertEquals(paths.includes('/p730.html'), false);
  assertEquals(paths.includes('/p715.html'), false);
  assertEquals(
    readResult?.skipped.filter((item) => item.reason === 'rolex').map((item) => item.sourceUrl).sort(),
    ['https://select-watch.tokyo/p744.html', 'https://select-watch.tokyo/p782.html'],
  );
  const cartierItem = readResult?.items.find((item) => item.sourceUrl.endsWith('/p783.html'));
  assertEquals(cartierItem?.currency, 'JPY');
  assertEquals(cartierItem?.priceCents, 42_000_000);
  assertEquals(cartierItem?.externalId, 'select:sel-6076');
  assertEquals(quartzHold({ title: cartierItem?.title ?? '', text: cartierItem?.text }), true);
  assertEquals(cartierItem?.available, true);
  const photos = cartierItem?.photoUrls ?? [];
  assertEquals(photos.length >= 3, true);
  assertEquals(new Set(photos).size, photos.length);
  assertEquals(photos.every((url) => url.startsWith('https://select-watch.tokyo/images/products/783/')), true);
  const omegaItem = readResult?.items.find((item) => item.sourceUrl.endsWith('/p780.html'));
  assertEquals(omegaItem?.priceCents, 25_800_000);
  assertEquals(omegaItem?.text.includes('1960s'), true);
  assertEquals(omegaItem?.text.includes('Year: 1960'), true);
  assertEquals(quartzHold({ title: omegaItem?.title ?? '', text: omegaItem?.text }), false);
  assertEquals(
    undatedHold({ title: omegaItem?.title ?? '', text: omegaItem?.text, sourceUrl: omegaItem?.sourceUrl }),
    false,
  );
  const parts = readResult?.items.find((item) => item.sourceUrl.endsWith('/p257.html'));
  assertEquals(parts?.holdReason, 'accessory');
  assertEquals(io.pauses.length > 0, true);
  assertEquals(io.pauses.every((ms) => ms === 1000), true);
});

Deno.test('a caliber written only as クォーツ is quartz, and 1974 is not held', async () => {
  const page = quartzOnly;
  const home = `<div class="prd_box fade-up cartier box"><a href="p900.html">
    <div class="prd_name"><p>CARTIER<br>タンク ローマン<br>1980年代製<br>&yen;420,000<span>（税込）</span></p></div>
    </a></div>`;
  const later = site({ '/': home, '/p900.html': page });
  const held = await fetchSelectItems('https://www.select-watch.tokyo/p900.html', 5, 1, later);
  const item = held?.items[0];
  assertEquals(item?.externalId, 'select:sel-9000');
  assertEquals(/\bquartz\b/i.test(item?.title ?? ''), false);
  assertEquals(quartzHold({ title: item?.title ?? '', text: item?.text }), true);
  assertEquals(item?.text.includes('1980s'), true);
  assertEquals(item?.text.includes('Year: 1980'), true);

  const earlyPage = page.replace('1980年代製', '1974年');
  const earlyHome = home.replace('1980年代製', '1974年');
  const early = site({ '/': earlyHome, '/p900.html': earlyPage });
  const published = await fetchSelectItems('https://select-watch.tokyo/', 5, 1, early);
  const vintage = published?.items[0];
  assertEquals(vintage?.text.includes('Year: 1974'), true);
  assertEquals(vintage?.text.includes('1970s'), false);
  assertEquals(quartzHold({ title: vintage?.title ?? '', text: vintage?.text }), false);
});

Deno.test('another host is not this catalogue', async () => {
  let called = false;
  const readResult = await fetchSelectItems('https://goldfingersvintage.com/', 5, 1, {
    fetchText: async () => {
      called = true;
      return { status: 200, body: '' };
    },
    pause: async () => {},
  });
  assertEquals(readResult, null);
  assertEquals(called, false);
});

Deno.test('a 302 robots file still reads the homepage, one page at a time', async () => {
  const io = site({
    '/': home,
    '/p783.html': cartier,
    '/p780.html': omega,
    '/p257.html': PARTS,
  });
  const readResult = await fetchSelectItems('https://select-watch.tokyo/', 20, 1, { ...io, maxPages: 1 });
  assertEquals(io.calls[0], '/robots.txt');
  assertEquals(readResult?.complete, false);
  assertEquals(readResult?.nextPage, 2);
  assertEquals(io.calls.includes('/p783.html'), true);
  assertEquals(io.calls.includes('/p780.html'), false);
  assertEquals(readResult?.items.length, 1);
});

Deno.test('Shopify products.json does not claim select-watch.tokyo', async () => {
  const calls: string[] = [];
  const read = await adapterItems('https://select-watch.tokyo/', 5, 1, {
    maxPages: 1,
    pause: async () => {},
    fetchText: async (url) => {
      calls.push(url.pathname);
      if (url.pathname === '/robots.txt') return { status: 302, body: '' };
      if (url.pathname === '/products.json') {
        return {
          status: 200,
          body: JSON.stringify({
            products: [{ id: 1, title: 'Shopify watch', handle: 'shopify-watch', variants: [{ price: '10.00' }] }],
          }),
        };
      }
      if (url.pathname === '/') return { status: 200, body: home };
      if (url.pathname === '/p783.html') return { status: 200, body: cartier };
      return { status: 404, body: '' };
    },
  });
  assertEquals(read?.provider, 'select');
  assertEquals(read?.items[0]?.priceCents, 42_000_000);
  assertEquals(read?.items[0]?.currency, 'JPY');
  assertEquals(calls.includes('/products.json'), false);
});
