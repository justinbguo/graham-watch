import assert from 'node:assert/strict';
import test from 'node:test';

import { closeScreen, type CloseNavigation } from './closeScreen.ts';

function press(canGoBack: boolean) {
  const calls: string[] = [];
  const navigation: CloseNavigation = {
    canGoBack: () => canGoBack,
    back: () => calls.push('back'),
    replace: (href) => calls.push(`replace ${href}`),
  };
  closeScreen(navigation);
  return calls;
}

test('close returns to the screen that opened the watch', () => {
  assert.deepEqual(press(true), ['back']);
});

test('close from a cold link replaces the listing with the buy feed', () => {
  assert.deepEqual(press(false), ['replace /']);
});
