import { useCallback } from 'react';

import { fitPhoto, type Size } from './rows';

export function FeedPhoto({ uri, frame }: { uri: string; frame: Size }) {
  const { width, height } = frame;
  const fit = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return;
      const apply = () => {
        if (!img.naturalWidth) return;
        const natural = { width: img.naturalWidth, height: img.naturalHeight };
        const box = fitPhoto({ width, height }, natural, window.devicePixelRatio || 1);
        img.style.width = `${box.width}px`;
        img.style.height = `${box.height}px`;
        img.style.opacity = '1';
      };
      apply();
      img.addEventListener('load', apply);
      return () => img.removeEventListener('load', apply);
    },
    [width, height],
  );
  return (
    <img
      ref={fit}
      data-testid="feed-card-photo"
      src={uri}
      alt=""
      decoding="async"
      draggable={false}
      style={{ display: 'block', width, height, objectFit: 'contain', opacity: 0 }}
    />
  );
}
