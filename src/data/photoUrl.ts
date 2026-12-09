export const LISTING_PHOTO_WIDTH = 1200;

const PHOTO_WIDTHS = [320, 480, 640, 960, LISTING_PHOTO_WIDTH];

export function photoWidthFor(displayPx: number, pixelRatio = 2): number {
  const need = Math.max(1, Math.ceil(displayPx * Math.max(pixelRatio, 1)));
  for (const width of PHOTO_WIDTHS) {
    if (width >= need) return width;
  }
  return LISTING_PHOTO_WIDTH;
}

export type PhotoResize = 'contain' | 'cover';

export function sizedPhotoUrl(url: string, width: number, resize?: PhotoResize): string {
  if (!url || (width >= LISTING_PHOTO_WIDTH && resize !== 'contain')) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const format = parsed.searchParams.get('format');
  if (format && /^\d+w$/.test(format)) {
    if (width >= LISTING_PHOTO_WIDTH) return url;
    parsed.searchParams.set('format', `${width}w`);
    return parsed.toString();
  }
  if (parsed.searchParams.has('width')) {
    if (width < LISTING_PHOTO_WIDTH) parsed.searchParams.set('width', String(width));
    if (resize === 'contain' && parsed.pathname.includes('/render/image/')) {
      parsed.searchParams.set('resize', 'contain');
    }
    return parsed.toString();
  }
  return url;
}

export function displayPhotoUrl(
  url: string,
  displayPx: number,
  pixelRatio: number,
  resize?: PhotoResize,
): string | undefined {
  if (displayPx <= 0) return undefined;
  return sizedPhotoUrl(url, photoWidthFor(displayPx, pixelRatio), resize);
}

export function boundDealerPhoto(url: string, width = LISTING_PHOTO_WIDTH): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.hostname === 'images.squarespace-cdn.com') {
    parsed.searchParams.set('format', `${width}w`);
    return parsed.toString();
  }
  if (parsed.hostname === 'cdn.shopify.com' || parsed.pathname.includes('/cdn/shop/')) {
    parsed.searchParams.set('width', String(width));
    return parsed.toString();
  }
  return url;
}
