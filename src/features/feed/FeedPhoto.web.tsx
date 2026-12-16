export function FeedPhoto({ uri, fallback }: { uri: string; width: number; fallback?: string | null }) {
  return (
    <img
      data-testid="feed-card-photo"
      src={uri}
      alt=""
      decoding="async"
      draggable={false}
      onError={(event) => {
        const img = event.currentTarget;
        if (!fallback || img.dataset.fellback === '1') return;
        img.dataset.fellback = '1';
        img.src = fallback;
      }}
      style={{ display: 'block', width: '100%', height: 'auto' }}
    />
  );
}
