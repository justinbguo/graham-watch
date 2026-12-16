import { assertEquals } from 'jsr:@std/assert@1';
import { Image } from 'npm:imagescript@3.20.6';

import { CARD_PHOTO_WIDTH, cardPhoto } from './cardPhoto.ts';

Deno.test('a wide photograph becomes a WebP no wider than the card', async () => {
  const source = new Image(1400, 900);
  source.fill(0xff224466);
  for (let y = 0; y < 900; y += 7) {
    for (let x = 0; x < 1400; x += 5) source.setPixelAt(x, y, 0xffc0a070 + ((x * 13 + y) % 180));
  }
  const jpeg = await source.encodeJPEG({ quality: 85 });
  const card = await cardPhoto(jpeg);
  assertEquals(card.kind, 'webp');
  if (card.kind !== 'webp') return;
  assertEquals(card.bytes.byteLength < jpeg.byteLength, true);
  const decoded = await Image.decode(card.bytes);
  assertEquals(decoded.width <= CARD_PHOTO_WIDTH, true);
  assertEquals(decoded.width, CARD_PHOTO_WIDTH);
  const aspect = decoded.width / decoded.height;
  assertEquals(Math.abs(aspect - 1400 / 900) < 0.02, true);
});

Deno.test('bytes that are not a photograph stay on the original file', async () => {
  assertEquals(await cardPhoto(Uint8Array.of(1, 2, 3, 4)), { kind: 'failed' });
});
