export type CloseNavigation = {
  canGoBack: () => boolean;
  back: () => void;
  replace: (href: '/') => void;
};

export function closeScreen(navigation: CloseNavigation) {
  navigation.back();
}
