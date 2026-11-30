import { router } from 'expo-router';

import { PausedFrame } from '@/components/PausedBanner';
import { CloseButton, Screen } from '@/components/ui';
import { StartChat } from '@/features/messages/StartChat';
import { closeScreen } from '@/lib/closeScreen';

export default function NewMessageRoute() {
  return (
    <PausedFrame>
      <Screen title="New message" action={<CloseButton onPress={() => closeScreen(router)} />} inSheet>
        <StartChat />
      </Screen>
    </PausedFrame>
  );
}
