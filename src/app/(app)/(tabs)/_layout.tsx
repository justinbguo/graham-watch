import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Tabs } from 'expo-router';

import { BuyTabIcon } from '@/components/BuyTabIcon';
import { TabBar } from '@/components/TabBar';
import { useIsDesktopWeb, useIsWide } from '@/lib/layout';
import { size } from '@/lib/design';
import { useTheme } from '@/providers/theme';

export default function TabsLayout() {
  const isDesktopWeb = useIsDesktopWeb();
  const isWide = useIsWide();
  const theme = useTheme();

  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.color.background },
        tabBarPosition: isDesktopWeb ? 'top' : isWide ? 'left' : 'bottom',
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Buy',
          tabBarIcon: ({ color, focused }) => <BuyTabIcon color={color} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="saved"
        options={{
          title: 'Wishlist',
          tabBarIcon: ({ color }) => (
            <MaterialCommunityIcons name="heart-outline" size={size.tabIcon} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
