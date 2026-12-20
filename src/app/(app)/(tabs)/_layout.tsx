import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Tabs } from 'expo-router';

import { BuyTabIcon } from '@/components/BuyTabIcon';
import { TabBar } from '@/components/TabBar';
import { useSavedWatches } from '@/data/saved';
import { DEALERS_SHEET_URL } from '@/lib/dealersSheet';
import { size } from '@/lib/design';
import { useIsDesktopWeb, useIsWide } from '@/lib/layout';
import { openExternal } from '@/lib/openExternal';
import { useTheme } from '@/providers/theme';

export default function TabsLayout() {
  const isDesktopWeb = useIsDesktopWeb();
  const isWide = useIsWide();
  const theme = useTheme();
  const savedCount = useSavedWatches().watches.length;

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
          title: 'New',
          tabBarIcon: ({ color, focused }) => <BuyTabIcon color={color} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="browse"
        options={{
          title: 'Browse',
          tabBarIcon: ({ color }) => (
            <MaterialCommunityIcons name="view-grid-outline" size={size.tabIcon} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="saved"
        options={{
          title: 'Wishlist',
          tabBarBadge: savedCount || undefined,
          tabBarIcon: ({ color }) => (
            <MaterialCommunityIcons name="heart-outline" size={size.tabIcon} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="dealers"
        options={{
          title: 'Dealers',
          tabBarIcon: ({ color }) => (
            <MaterialCommunityIcons name="storefront-outline" size={size.tabIcon} color={color} />
          ),
        }}
        listeners={{
          tabPress: (event) => {
            event.preventDefault();
            openExternal(DEALERS_SHEET_URL);
          },
        }}
      />
    </Tabs>
  );
}
