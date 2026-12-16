import { useState } from 'react';
import { Image } from 'expo-image';

import { feed } from '@/lib/design';

export function FeedPhoto({
  uri,
  fallback,
  width,
}: {
  uri: string;
  width: number;
  fallback?: string | null;
}) {
  const [src, setSrc] = useState(uri);
  const [aspect, setAspect] = useState<number>(feed.placeholderAspect);
  return (
    <Image
      testID="feed-card-photo"
      source={{ uri: src }}
      contentFit="contain"
      cachePolicy="disk"
      transition={0}
      accessible={false}
      onError={() => {
        if (fallback && src !== fallback) setSrc(fallback);
      }}
      onLoad={({ source }) => {
        if (source.width && source.height) setAspect(source.width / source.height);
      }}
      style={{ width, height: width / aspect }}
    />
  );
}
