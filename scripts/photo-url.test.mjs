import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LISTING_PHOTO_WIDTH,
  boundDealerPhoto,
  displayPhotoUrl,
  photoWidthFor,
  sizedPhotoUrl,
} from '../src/data/photoUrl.ts';

test('a squarespace cover asks for the card width', () => {
  const url = boundDealerPhoto(
    'https://images.squarespace-cdn.com/content/v1/abc/photo.jpg?format=2500w',
  );
  assert.equal(
    url,
    `https://images.squarespace-cdn.com/content/v1/abc/photo.jpg?format=${LISTING_PHOTO_WIDTH}w`,
  );
});

test('a shopify cover asks for the card width', () => {
  const url = boundDealerPhoto('https://cdn.shopify.com/s/files/1/2/3/files/watch.jpg?v=1');
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('width'), String(LISTING_PHOTO_WIDTH));
  assert.equal(parsed.searchParams.get('v'), '1');
});

test('a shopify file on the shop domain asks for the card width', () => {
  const url = boundDealerPhoto('https://shop.example/cdn/shop/files/watch.jpg?v=9');
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('width'), String(LISTING_PHOTO_WIDTH));
  assert.equal(parsed.searchParams.get('v'), '9');
});

test('a grid cell asks for a width under the card', () => {
  assert.equal(photoWidthFor(180, 2), 480);
  assert.equal(photoWidthFor(480, 2), 960);
  assert.ok(photoWidthFor(180, 2) < LISTING_PHOTO_WIDTH);
  const sized = sizedPhotoUrl(
    'https://images.squarespace-cdn.com/content/v1/abc/photo.jpg?format=1200w',
    480,
  );
  assert.equal(sized, 'https://images.squarespace-cdn.com/content/v1/abc/photo.jpg?format=480w');
});

test('an unknown dealer file is left untouched', () => {
  const url = 'https://dealer.example/watches/original.jpg';
  assert.equal(boundDealerPhoto(url), url);
});

test('a feed card asks the dealer CDN for twice its width and nothing else', () => {
  const shopify = new URL(displayPhotoUrl('https://cdn.shopify.com/s/files/1/watch.jpg?v=1', 296, 2));
  assert.equal(shopify.searchParams.get('width'), '640');
  assert.equal(shopify.searchParams.has('height'), false);
  assert.equal(shopify.searchParams.has('crop'), false);
  const squarespace = new URL(displayPhotoUrl('https://images.squarespace-cdn.com/content/v1/a/b.jpg', 163, 2));
  assert.equal(squarespace.searchParams.get('format'), '480w');
  assert.equal(displayPhotoUrl('http://127.0.0.1:8799/photos/portrait.png?width=1200', 296, 2), 'http://127.0.0.1:8799/photos/portrait.png?width=640');
  assert.equal(displayPhotoUrl('https://dealer.example/a.jpg', 296, 2), 'https://dealer.example/a.jpg');
});
