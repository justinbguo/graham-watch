import { useState } from 'react';
import { Image } from 'expo-image';

import { feed } from '@/lib/design';

export function FeedPhoto({ uri, width }: { uri: string; width: number }) {
  const [aspect, setAspect] = useState<number>(feed.placeholderAspect);
  return (
    <Image
      testID="feed-card-photo"
      source={{ uri }}
      contentFit="contain"
      cachePolicy="disk"
      transition={0}
      accessible={false}
      onLoad={({ source }) => {
        if (source.width && source.height) setAspect(source.width / source.height);
      }}
      style={{ width, height: width / aspect }}
    />
  );
}
