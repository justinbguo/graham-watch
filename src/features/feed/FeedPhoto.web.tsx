import type { Size } from './rows';

export function FeedPhoto({ uri, box, onAspect }: { uri: string; box: Size; onAspect: (aspect: number) => void }) {
  return (
    <img
      data-testid="feed-card-photo"
      src={uri}
      alt=""
      decoding="async"
      draggable={false}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget;
        if (naturalWidth && naturalHeight) onAspect(naturalWidth / naturalHeight);
      }}
      style={{ display: 'block', width: box.width, height: box.height, objectFit: 'contain' }}
    />
  );
}
