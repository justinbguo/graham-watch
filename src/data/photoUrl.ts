export const LISTING_PHOTO_WIDTH = 1200;

const PHOTO_WIDTHS = [320, 480, 640, 960, LISTING_PHOTO_WIDTH];

export function photoWidthFor(displayPx: number, pixelRatio = 2): number {
  const need = Math.max(1, Math.ceil(displayPx * Math.max(pixelRatio, 1)));
  for (const width of PHOTO_WIDTHS) {
    if (width >= need) return width;
  }
  return LISTING_PHOTO_WIDTH;
}

export function sizedPhotoUrl(url: string, width: number): string {
  if (!url || width >= LISTING_PHOTO_WIDTH) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const format = parsed.searchParams.get('format');
  if (format && /^\d+w$/.test(format)) {
    parsed.searchParams.set('format', `${width}w`);
    return parsed.toString();
  }
  if (parsed.searchParams.has('width')) {
    parsed.searchParams.set('width', String(width));
    return parsed.toString();
  }
  return url;
}

export function displayPhotoUrl(url: string, displayPx: number, pixelRatio: number): string {
  const width = photoWidthFor(displayPx, pixelRatio);
  return sizedPhotoUrl(boundDealerPhoto(url, width), width);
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

const LISTING_PHOTO_BUCKET = 'listing-photos';

export function listingObjectUrl(supabaseUrl: string, path: string): string {
  const base = supabaseUrl.replace(/\/$/, '');
  const encoded = path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `${base}/storage/v1/object/public/${LISTING_PHOTO_BUCKET}/${encoded}`;
}

export type CardPhotoRef = {
  sourceUrl: string;
  storagePath: string | null;
  cardPath: string | null;
};

export function cardPhotoSources(
  supabaseUrl: string,
  photo: CardPhotoRef,
): { uri: string; fallback: string | null } {
  const original = photo.storagePath ? listingObjectUrl(supabaseUrl, photo.storagePath) : photo.sourceUrl;
  if (!photo.cardPath || photo.cardPath === photo.storagePath) return { uri: original, fallback: null };
  return { uri: listingObjectUrl(supabaseUrl, photo.cardPath), fallback: original };
}
