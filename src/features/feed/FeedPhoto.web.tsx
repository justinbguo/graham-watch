export function FeedPhoto({ uri }: { uri: string; width: number }) {
  return (
    <img
      data-testid="feed-card-photo"
      src={uri}
      alt=""
      decoding="async"
      draggable={false}
      style={{ display: 'block', width: '100%', height: 'auto' }}
    />
  );
}
