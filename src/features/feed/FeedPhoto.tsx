import { Image } from 'expo-image';

import type { Size } from './rows';

export function FeedPhoto({ uri, box, onAspect }: { uri: string; box: Size; onAspect: (aspect: number) => void }) {
  return (
    <Image
      testID="feed-card-photo"
      source={{ uri }}
      contentFit="contain"
      cachePolicy="disk"
      transition={0}
      accessible={false}
      onLoad={({ source }) => {
        if (source.width && source.height) onAspect(source.width / source.height);
      }}
      style={box}
    />
  );
}
