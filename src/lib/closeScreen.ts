export type CloseNavigation = {
  canGoBack: () => boolean;
  back: () => void;
  replace: (href: '/') => void;
};

export function closeScreen(navigation: CloseNavigation) {
  if (navigation.canGoBack()) navigation.back();
  else navigation.replace('/');
}
