import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LISTING_PHOTO_WIDTH,
  boundDealerPhoto,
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

test('a grid tile asks the image service for the whole photograph', () => {
  const source =
    'https://project.supabase.co/storage/v1/render/image/public/listing-photos/a/0.jpg?width=1200&quality=75&format=webp';
  const contained = new URL(sizedPhotoUrl(source, 480, 'contain'));
  assert.equal(contained.searchParams.get('width'), '480');
  assert.equal(contained.searchParams.get('resize'), 'contain');
  assert.equal(contained.searchParams.get('quality'), '75');
  assert.equal(contained.searchParams.get('format'), 'webp');
  const covered = new URL(sizedPhotoUrl(source, 480));
  assert.equal(covered.searchParams.get('width'), '480');
  assert.equal(covered.searchParams.get('resize'), null);
  const full = new URL(sizedPhotoUrl(source, 1200, 'contain'));
  assert.equal(full.searchParams.get('width'), '1200');
  assert.equal(full.searchParams.get('resize'), 'contain');
  const shopify = new URL(
    sizedPhotoUrl('https://cdn.shopify.com/s/files/1/2/3/files/watch.jpg?width=1200&v=1', 480, 'contain'),
  );
  assert.equal(shopify.searchParams.get('width'), '480');
  assert.equal(shopify.searchParams.get('resize'), null);
  assert.equal(shopify.searchParams.get('v'), '1');
});
