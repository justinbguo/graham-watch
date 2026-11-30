import assert from 'node:assert/strict';
import test from 'node:test';

import { leave } from './leave.ts';

test('close goes back when the listing was opened in the app', () => {
  const calls: string[] = [];
  leave({
    canGoBack: () => true,
    back: () => calls.push('back'),
    replace: () => calls.push('replace'),
  });
  assert.deepEqual(calls, ['back']);
});

test('close on a cold link replaces the listing with the buy feed', () => {
  const calls: string[] = [];
  leave({
    canGoBack: () => false,
    back: () => calls.push('back'),
    replace: (href) => calls.push(`replace ${href}`),
  });
  assert.deepEqual(calls, ['replace /']);
});
