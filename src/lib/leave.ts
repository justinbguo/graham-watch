type LeaveNavigation = {
  canGoBack(): boolean;
  back(): void;
  replace(href: '/'): void;
};

export function leave(navigation: LeaveNavigation) {
  navigation.back();
}
