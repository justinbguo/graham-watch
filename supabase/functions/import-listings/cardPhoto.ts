import { Image } from 'npm:imagescript@3.20.6';

export const CARD_PHOTO_WIDTH = 960;

export type CardPhoto =
  | { kind: 'webp'; bytes: Uint8Array }
  | { kind: 'original' }
  | { kind: 'failed' };

export async function cardPhoto(bytes: Uint8Array): Promise<CardPhoto> {
  let image: Image;
  try {
    image = await Image.decode(bytes);
  } catch {
    return { kind: 'failed' };
  }
  if (image.width > CARD_PHOTO_WIDTH) image.resize(CARD_PHOTO_WIDTH, Image.RESIZE_AUTO);
  try {
    const webp = await image.encodeWebP({ quality: 75 });
    if (webp.byteLength > 0 && webp.byteLength < bytes.byteLength) return { kind: 'webp', bytes: webp };
    return { kind: 'original' };
  } catch {
    return { kind: 'failed' };
  }
}
