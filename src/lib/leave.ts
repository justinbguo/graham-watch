type LeaveNavigation = {
  canGoBack(): boolean;
  back(): void;
  replace(href: '/'): void;
};

export function leave(navigation: LeaveNavigation) {
  if (navigation.canGoBack()) navigation.back();
  else navigation.replace('/');
}
