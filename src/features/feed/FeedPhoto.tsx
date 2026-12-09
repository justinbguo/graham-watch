import { Image } from 'expo-image';
import { useState } from 'react';
import { PixelRatio } from 'react-native';

import { fitPhoto, type Size } from './rows';

export function FeedPhoto({ uri, frame }: { uri: string; frame: Size }) {
  const [natural, setNatural] = useState<Size | null>(null);
  const box = natural ? fitPhoto(frame, natural, PixelRatio.get()) : frame;
  return (
    <Image
      testID="feed-card-photo"
      source={{ uri }}
      contentFit="contain"
      cachePolicy="disk"
      transition={0}
      accessible={false}
      onLoad={(event) => setNatural({ width: event.source.width, height: event.source.height })}
      style={box}
    />
  );
}
