import type { TextStyle } from 'react-native';

import { Platform } from './platform.ts';

/**
 * Live design tokens. docs/DESIGN.md is the why; this file is the numbers the
 * UI actually reads. Change them together. A value that exists only in the
 * markdown is a value nobody follows.
 */

/**
 * One light scheme. Depth is the step from `background` to `surface`; nothing
 * is outlined. `accent` is the page's type colour, so a button is near-black
 * with `onAccent` type. The tab bar is the one dark surface: `bar` tones in
 * white at two strengths, so it reads as the app's floor.
 */
export const color = {
  background: '#FBF9F5',
  surface: '#F3EDE3',
  border: '#DFD7C8',
  text: '#17140F',
  textMuted: '#6E6656',
  accent: '#17140F',
  onAccent: '#FBF9F5',
  danger: '#9A2B20',
  saved: '#D93025',
  onBar: 'rgba(255, 255, 255, 0.55)',
  onBarActive: '#FFFFFF',
  badge: '#D93025',
  onBadge: '#FFFFFF',
  glassFill: 'rgba(22, 20, 17, 0.52)',
  glassBorder: 'rgba(255, 255, 255, 0.16)',
  glassWell: 'rgba(255, 255, 255, 0.12)',
  photoOutline: 'rgba(23, 20, 15, 0.12)',
} as const;

/** Native blur strength and web fallback for `LiquidGlass`. */
export const glass = {
  intensity: 72,
  blurPx: 28,
} as const;

export const barChrome = {
  blurTint: 'dark' as const,
} as const;

export type ThemeColors = { [K in keyof typeof color]: string };

export type Theme = { color: ThemeColors };

export const theme: Theme = { color };

/**
 * Neue Haas Grotesk, in the two optical sizes the family is cut in. Text below
 * 20pt, Display at 20 and above.
 *
 * The file is the weight. SDK 57 loads each static file as its own family, and
 * a `fontWeight` on top of one synthesises a fake bold on Android. iOS groups
 * the files back into one family and then serves Roman unless `cut` also names
 * the weight. Medium (65) is the step between Roman (55) and Bold (75).
 */
export const face = {
  text: {
    regular: 'NHaasGroteskTXPro-55Rg',
    medium: 'NHaasGroteskTXPro-65Md',
    bold: 'NHaasGroteskTXPro-75Bd',
  },
  display: {
    regular: 'NHaasGroteskDSPro-55Rg',
    medium: 'NHaasGroteskDSPro-65Md',
    bold: 'NHaasGroteskDSPro-75Bd',
  },
} as const;

function cut(family: string, weight?: '500' | '700'): TextStyle {
  return Platform.OS === 'ios' && weight ? { fontFamily: family, fontWeight: weight } : { fontFamily: family };
}

export const tracking = {
  wordmarkHeader: -0.8,
  display: -0.8,
  title: -0.4,
} as const;

export const type = {
  wordmarkHeader: {
    ...cut(face.display.bold, '700'),
    fontSize: 22,
    lineHeight: 36,
    letterSpacing: tracking.wordmarkHeader,
    includeFontPadding: false,
  },
  display: {
    ...cut(face.display.bold, '700'),
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: tracking.display,
  },
  title: {
    ...cut(face.display.medium, '500'),
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: tracking.title,
  },
  label: {
    fontFamily: face.text.regular,
    fontSize: 14,
    lineHeight: 20,
  },
  labelStrong: {
    ...cut(face.text.medium, '500'),
    fontSize: 14,
    lineHeight: 20,
  },
  caption: {
    fontFamily: face.text.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  /** Digits on a tab glyph. Caption size, in the bold cut, so two digits hold. */
  badge: {
    ...cut(face.text.bold, '700'),
    fontSize: 13,
    lineHeight: 18,
  },
} satisfies Record<string, TextStyle>;

export const space = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

/** Padding jobs. Reach for these instead of guessing a step on `space`. */
export const inset = {
  screen: space.lg,
  controlY: space.sm,
} as const;

/** Vertical rhythm between siblings. */
export const stack = {
  related: space.md,
} as const;

export const shadow = {
  card: '0 2px 4px rgba(23, 20, 15, 0.06), 0 14px 32px rgba(23, 20, 15, 0.16)',
} as const;

export const radius = {
  sm: 4,
  md: 6,
  lg: 10,
  full: 9999,
} as const;

export const motion = {
  smooth: 280,
} as const;

/** Minimum tappable area. Anything smaller needs hitSlop to reach it. */
export const HIT_TARGET = 44;

/**
 * Single-line control type: one vertical centre line for icon and label.
 * Paragraph `lineHeight` on a one-line control lifts the label on iOS.
 */
export const controlText = {
  label: {
    fontFamily: type.labelStrong.fontFamily,
    fontSize: type.labelStrong.fontSize,
    lineHeight: type.labelStrong.fontSize,
    includeFontPadding: false,
  } satisfies TextStyle,
};

/**
 * Maximum content widths. A phone is narrower than every value here, so these
 * only bite once a window has room to spare.
 */
export const layout = {
  reading: 560,
  feed: 1600,
  card: 480,
  desktopColumnShare: 1,
  /** The glyph column on a wide window: one tab wide, plus air either side. */
  rail: 88,
  filterRail: 248,
  desktopHeader: 32 + space.sm + space.md + 2,
} as const;

export type LayoutWidth = Exclude<keyof typeof layout, 'desktopColumnShare' | 'rail' | 'filterRail' | 'desktopHeader'>;

export const WIDE_BREAKPOINT = 900;

export const feed = {
  fourAcross: 1024,
  threeAcross: 768,
  columnGap: space.md,
  rowGap: space.xl,
  placeholderAspect: 1,
  tallestAspect: 1,
  minTextShare: 0.6,
  saveIcon: 24,
  /** Web hover glow on the save heart. Native has no hover, so it never shows there. */
  saveHoverGlow: 8,
  dealerIcon: 16,
} as const;

export const size = {
  headerLogo: 36,
  /** Desktop web header nav pill height. Below `controlMin` so the row stays light. */
  desktopNavPill: 32,
  /** The tab bar itself, before the home-indicator inset padded under it. */
  tabBar: 68,
  /** Tab glyphs are larger than the rest: they carry no word under them. */
  tabIcon: 28,
  badge: 18,
  rule: 2,
  controlMin: HIT_TARGET + space.sm,
} as const;
