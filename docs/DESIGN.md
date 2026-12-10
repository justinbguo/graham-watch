# Graham design system

The rules the interface follows. Tokens live in `src/lib/design.ts`; this file
says what they mean and when to reach for each one. Change them together — a
rule nobody encoded is a rule nobody follows.

## Principle

The app is a viewing room, not a dashboard. A watch is the only thing on screen
worth looking at, so the interface gets out of its way: generous space, few
rules and borders, no colour that isn't doing a job. When in doubt, remove the
element rather than restyle it.

## Colour

Warm neutrals only. A blue-grey palette reads like a fintech dashboard; vintage
watches want paper, brass, and patina. Every value is a semantic token, never a
literal hex in a component.

There is one scheme, and it is light. The app opens light on every platform and
there is no setting that changes it.

| Token | Job |
| --- | --- |
| `background` | The page itself |
| `surface` | The fill of anything sitting on the page |
| `border` | Hairlines between content, such as the desktop header's bottom rule |
| `text` | Primary reading colour |
| `textMuted` | Supporting copy |
| `accent` / `onAccent` | A filled button and the type on it. The inverse of the page |
| `danger` | An error line, and nothing else |
| `onBar` / `onBarActive` | The tab dock's idle glyphs at 55% white, and the one you are on in full white |
| `badge` / `onBadge` | A count on a tab, red with white numerals |
| `glassFill` / `glassBorder` / `glassWell` | The frosted tab dock, its edge, and the well behind the current tab |

Contrast floor is 4.5:1 for body text, 3:1 for large text and icons.

## Nothing is drawn with an outline

Not a card, not a tile, not a panel, and not a button either. Everything that
is a thing is a block of colour, and the step from `background` to `surface` is
the only thing saying where it starts and stops.

Hairlines survive where they separate content rather than enclose it. A single
edge is punctuation. Four edges are a box.

An icon-only control is the glyph and nothing else. The touch target is
`HIT_TARGET` (44) of empty space around it, which is invisible and enough.

The one shadow is `shadow.card`, under the floating phone tab dock. The one
other glow is the save heart's web hover (`feed.saveHoverGlow`), a white text
shadow on the glyph.

## Typography

**Neue Haas Grotesk**, for the entire interface.

The family is cut in two optical sizes, and this app uses both. `face.text`
below 20pt, `face.display` at 20 and above. Each style in `type` names the
file. The six files load once, in the root layout, in one `useFonts` call.

The file is the weight. `regular` (Roman, 55) is for reading, `medium` (65)
leads a block, `bold` (75) announces a screen. A `fontWeight` on top of one of
these files synthesises a fake bold on Android, so Android styles set
`fontFamily` and nothing else. iOS groups the files into one family and serves
Roman unless the style also names the weight. `cut` adds that weight on iOS
only.

Only the sizes above the body scale take `letterSpacing`, and only a little.

| Style | Use |
| --- | --- |
| `wordmarkHeader` | `GRAHAM` in the desktop header. Display bold at 22pt |
| `display` | Screen titles |
| `title` | Section headings, empty-state headlines |
| `label` / `labelStrong` | Body copy and button labels. Medium is this app's semibold |
| `caption` | Hints |
| `badge` | A count on a tab glyph. Caption size, bold cut |

Never set `fontSize`, `fontFamily`, or `letterSpacing` directly. Spread a style
from `type`.

## Capitalization

Nothing is set in all caps. No `textTransform: 'uppercase'`, no shouting string
literals. Sentence case for everything we write. Title case only for proper
nouns and the tab names. The wordmark is the one string set in capitals, and
the letters are written that way.

Listing text is dealer data, printed as imported. An initialism like IWC or a
reference like `ST 145.022` is correct in caps, so we never re-case a brand,
model, or reference.

## Identity

`GRAHAM`, drawn by `Wordmark` in `type.wordmarkHeader`, sits at the left of the
desktop web header. Its line height matches `size.headerLogo` so the letters
share a row with the nav pills. The launcher mark stays on the launcher. Do not
invent a crest, heritage date, or seal to imply history the product does not
have.

## Space and shape

Spacing comes from `space` — `xs` 4, `sm` 8, `md` 16, `lg` 24, `xl` 32, `xxl`
48. Nothing in between. The only off-scale values are 1px hairlines and
`size.rule` (2).

- `inset.screen` (24) is the page gutter.
- `inset.controlY` (8) pads a button top and bottom. A capsule's horizontal
  padding is half its height (`size.controlMin / 2`); anything closer sits
  under the rounded end, and iOS clips it.
- `stack.related` (16) groups siblings such as a message and its button.

Radius comes from `radius` — `md` 6, `lg` 10, and `full` for anything you press
that carries a word.

## Touch and motion

- `HIT_TARGET` is 44 on every platform. Anything smaller needs `hitSlop`.
- Animation runs in Reanimated worklets on the UI thread. Never drive a frame
  from React state.
- `motion.smooth` (280ms) is the tab glyph cross-fade. Nothing bounces.
- A press answers on its own control: a tab scales under the thumb, a capsule
  dims while the finger is down.

## Components

- A component reads colour through `useThemedStyles(factory)`.
- Style factories live at the bottom of the file they serve, named
  `<thing>Styles`.
- If two screens need the same piece, it moves to `src/components/`.
- A filled button is an `accent` capsule with a centred `onAccent` label.
  `ghost` drops the fill and its label is `text`.

## The feed

Buy is one list of cards under day headings in `type.title`. `feed` holds its
numbers: four across from `feed.fourAcross` (1024), three from
`feed.threeAcross` (768), two below. Cards sit `feed.columnGap` (16) apart, and
rows `feed.rowGap` (32). The grid fills the window inside `inset.screen` (24)
up to `layout.feed` (1600), then centres: a card is 336 wide at 1440, 296 at
1280, and 376 at the cap.

A card is the photo, then three lines: maker in `labelStrong`, reference or
model in `label`, year and price in `label` on `textMuted`. No border, no
shadow, no dealer name, no specs. Each line is one line and ellipsizes.

Wishlist is the same grid with no day headings, newest save first.

The heart sits in the photo's top-right corner in a `HIT_TARGET` box: the
outline glyph at `feed.saveIcon` (24), `text` when unsaved and `saved` when
saved. On web hover the unsaved glyph turns white with a white glow. It is a sibling of the card's link, not inside it, so a press saves
without opening the dealer.

The photo fills the card width in its own shape, so its height is the width
over the file's aspect. It is never cropped and carries no bars, and a small
file is scaled up to the card width. Cards in a row align at the top and each
card's text sits under its own photo. Until a photo loads its box is
`feed.placeholderAspect` (4:5) on `surface`, and the measured aspect is kept for
the session by photo URL. A photo taller than `feed.tallestAspect` (1:2) or
wider than `feed.widestAspect` (3:1) is letterboxed on `surface` at that limit.
The request asks the dealer CDN for a width only, about twice the card width.

## Alignment

Type on the page aligns left. A heading, a paragraph, and an empty state all
start at the left padding of their column. A button's label is centred in the
capsule, and a glyph-only control sits in the middle of its hit target. The
content column is centred in a wide window.

## Iconography

One family: `MaterialCommunityIcons`, always the outline cut. A selected
control changes colour. It does not swap to the filled twin. The Buy tab is the
commissioned `assets/watch.svg`, a case with its strap, at `size.tabIcon`,
tinted by `expo-image`. An icon-only control needs an `accessibilityLabel` that
names what it does.

## Platform

One codebase, one visual language. Web is the same design with room left over.

### The page fills the window

Content stays in a centred column with a ceiling from `layout`. `Screen`
applies the cap. Pass `width` only to leave the default `reading` (560).
Buy and Wishlist pass `width="window"` and the list caps the content at
`layout.feed` (1600), so the wheel scrolls in the margins too. `card` (480) is the phone tab dock's widest. On desktop web
inside `(tabs)`, `Screen` uses the `desktopColumnShare` column, which is the
window.

### Size comes from measurement, not from the window

Read a live size with `useWindowDimensions`, or measure the element with
`onLayout`. Never `Dimensions.get('window')` at module scope: on web it is wrong
the moment somebody resizes the browser.

### Safe area, and who owns which edge

Insets come from `react-native-safe-area-context`. Never hardcode a number for a
notch, a Dynamic Island, or a home indicator. `Screen` pads the insets from
`useSafeAreaInsets`. A screen inside `(tabs)` passes `inTabs`: below
`WIDE_BREAKPOINT` the tab dock already stands in the home-indicator strip, so the
screen does not pad the bottom twice.

### Browser chrome

`hideScrollbars` hides the web scrollbar document-wide, because there is no
style prop for browser chrome and a permanent bar on Windows reads as a seam
beside a photograph.

### Pointer and keyboard

- Navigation runs along the bottom below `WIDE_BREAKPOINT` (900). Above it on
  native the same routes stand in `layout.rail` at the left. On desktop web
  they become text pills in `layout.desktopHeader` at the top.
- Hover is a web-only hint and never the only signal.
- Branch on width, not on `Platform.OS`. `Platform.OS` is for capability.

## The tab bar is a glass dock

`TabBar` draws the tabs; the navigator only says which routes exist, what each
is called, what count it carries, and which edge the bar sits on.

On a phone it is a `LiquidGlass` pill — `expo-blur` over the page, `glassFill`
and `glassBorder`, `radius.full`, floated in the screen gutter above the home
indicator, on `shadow.card`. On a wide native window the same material stacks in
a rounded rail at the left. Glyphs use `onBar` idle and `onBarActive` on the
current tab, which also gets a `glassWell` behind its icon.

On desktop web the bar is `DesktopTabHeader`: the wordmark, then centred text
pills on `background`, and a `border` rule under `layout.desktopHeader`. The
current pill is `accent` with `onAccent` type.

No words under the glyphs. The word survives as each tab's accessibility label.
Glyphs are `MaterialCommunityIcons` outline at `size.tabIcon`, 28pt. Buy is
`assets/watch.svg` at that size, and `assets/watch-tab-active.svg`, a heavier
stroke, when it is the current tab.

A tab may carry a count. The screen declares it with `tabBarBadge`; the bar
draws it half on the glyph's top-right corner in `badge` with `onBadge`
numerals, and folds it into the spoken label. The bar never runs a query to
find a number out.

Press behaviour is the navigator's: emit `tabPress`, stop if something
prevented the default, then navigate. On web a tab is a button rather than a
link, because the hook that builds those hrefs is internal to the vendored
navigator.

## The operator console wears the app's clothes

The console is a separate web app — Vite and plain CSS, no React Native. Its
palette lives in `operator/src/index.css` and is dark only, because a tool
nobody sees but us does not need a second palette. The type scale in px, the
space and radius steps, `HIT_TARGET`, and the six Neue Haas files come from the
app, the fonts referenced out of `assets/fonts/` rather than copied, because two
copies of a licensed font drift. Tables are set at `label` and `caption`, not
`body`: the scale is the app's; the density is a tool's.

A filled button is `accent` with `onAccent` type, so the one consequential
action on a row — **Publish**, **Pull back** — is the one that is light.
Everything reversible is `ghost`. Nothing carries an outline except the
separator under a table row.

**Dealers comes first and opens first.** The shops are the screen the tool
exists for.

**A row's facts are columns, not a disclosure.** The description clamps to two
lines with the full text on hover. The shop's watches stay in the dropdown,
because that is a list rather than a fact. The arrow that opens it is a
`chevron-right` path from Material Community Icons in a 44px box.

**A header names its column on one line.** Gutters are `space.sm`, a row's own
buttons take compact padding, and the shop's contact address sits under its
name. Nine columns fit a laptop at 1440. A narrower window scrolls the table
sideways inside the page, never the page itself.
