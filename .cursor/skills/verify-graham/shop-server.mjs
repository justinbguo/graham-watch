/**
 * A one-watch Shopify catalogue plus the chat-completion shape publish expects.
 *
 * The edge runtime reaches this container by name. Hosted import still calls
 * the shop's own feed and api.openai.com. This stand-in exists so a local
 * proof can run that same path without a fixture body.
 */

import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';

const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGf/9k=',
  'base64',
);

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function solidPng(width, height, red, green, blue) {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 3] = red;
    row[2 + x * 3] = green;
    row[3 + x * 3] = blue;
  }
  const raw = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y += 1) row.copy(raw, y * row.length);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const FEED_PHOTOS = {
  'portrait.png': solidPng(960, 1280, 20, 44, 82),
  'landscape.png': solidPng(1600, 1067, 142, 92, 42),
  'square.png': solidPng(1200, 1200, 32, 92, 70),
  'tiny.png': solidPng(240, 180, 164, 42, 42),
};

const listing = {
  brand: 'Catalog Proof',
  model: 'Live Door',
  reference: 'CAT-1',
  year: 1968,
  caliber: null,
  winding: 'manual',
  case_size_mm: 36,
  case_material: 'yellow_gold',
  dial_color: 'black',
  style: 'dress',
  complications: [],
  condition: null,
  has_box: null,
  has_papers: null,
  price_cents: 100000,
  currency: 'USD',
  description: 'A proof watch published through the catalogue path.',
};

const products = {
  products: [
    {
      id: 9001,
      title: 'Live Door',
      handle: 'live-door',
      vendor: 'Catalog Proof',
      product_type: 'Watch',
      body_html: '<p>A 1968 proof watch with three photographs.</p>',
      published_at: '2026-11-07T00:00:00Z',
      variants: [{ price: '1000.00', available: true, sku: 'CAT-1' }],
      images: [1, 2, 3].map((position) => ({
        src: `http://graham-catalog-shop:8799/photos/${position}.jpg`,
      })),
    },
  ],
};

function send(response, status, type, body) {
  response.writeHead(status, { 'content-type': type });
  response.end(body);
}

createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://graham-catalog-shop:8799');
  if (url.pathname === '/robots.txt') {
    send(response, 200, 'text/plain', 'User-agent: *\nAllow: /\n');
    return;
  }
  if (url.pathname === '/products.json') {
    send(response, 200, 'application/json', JSON.stringify(products));
    return;
  }
  if (url.pathname === '/meta.json') {
    send(response, 200, 'application/json', JSON.stringify({ currency: 'USD', name: 'Catalog Proof' }));
    return;
  }
  if (url.pathname.startsWith('/photos/')) {
    const name = url.pathname.slice('/photos/'.length);
    const feed = FEED_PHOTOS[name];
    if (feed) {
      response.setHeader('x-graham-feed-photo', name);
      send(response, 200, 'image/png', feed);
      return;
    }
    send(response, 200, 'image/jpeg', TINY_JPEG);
    return;
  }
  if (url.pathname.startsWith('/watches/')) {
    send(response, 200, 'text/html; charset=utf-8', '<!doctype html><title>Dealer</title><p>Dealer page</p>');
    return;
  }
  if (url.pathname === '/v1/chat/completions' && request.method === 'POST') {
    send(
      response,
      200,
      'application/json',
      JSON.stringify({ choices: [{ message: { content: JSON.stringify(listing) } }] }),
    );
    return;
  }
  send(response, 404, 'text/plain', 'missing');
}).listen(8799);
