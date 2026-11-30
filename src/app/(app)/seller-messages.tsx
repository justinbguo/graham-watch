import { router } from 'expo-router';

import { MessagesScreen } from '@/features/messages/MessagesScreen';
import { closeScreen } from '@/lib/closeScreen';
import { useSession } from '@/providers/session';

export default function SellerMessagesRoute() {
  const { userId, isSignedIn } = useSession();

  if (!isSignedIn || !userId) {
    closeScreen(router);
    return null;
  }

  return (
    <MessagesScreen
      userId={userId}
      back={{ label: 'Deal', onPress: () => closeScreen(router) }}
    />
  );
}
