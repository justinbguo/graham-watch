import assert from 'node:assert/strict';
import test from 'node:test';

import {
  guestTitle,
  parseGuest,
  parseGuests,
  sessionsNewestFirst,
  summarizeSession,
  visibleGuests,
} from './guestsModel.ts';

test('a list row keeps its counts, and operator rows are the ones hidden by default', () => {
  const [operator, guest] = parseGuests([
    {
      guest_key: 'op-12345678',
      first_seen_at: '2026-11-01T00:00:00Z',
      last_seen_at: '2026-11-12T18:00:00Z',
      sessions: 3,
      listings_viewed: 4,
      passes: 1,
      dealer_clicks: 2,
      inquiry_opens: 0,
      dealers: [{ name: 'Vault', count: 5 }],
      brands: [{ name: 'Omega', count: 4 }],
      country: 'US',
      device: 'web-desktop',
      claimed_by: 'user-1',
      claimed_name: 'Ada',
      operator: true,
    },
    {
      guest_key: 'guest-999999',
      first_seen_at: '2026-11-02T00:00:00Z',
      last_seen_at: '2026-11-11T18:00:00Z',
      sessions: 1,
      listings_viewed: 2,
      passes: 1,
      operator: false,
    },
  ]);

  assert.equal(operator?.sessions, 3);
  assert.equal(operator?.listingsViewed, 4);
  assert.equal(operator?.passes, 1);
  assert.equal(operator?.dealerClicks, 2);
  assert.equal(operator?.dealers[0]?.name, 'Vault');
  assert.equal(operator?.dealers[0]?.count, 5);
  assert.equal(operator?.brands[0]?.name, 'Omega');
  assert.equal(operator?.country, 'US');
  assert.equal(operator?.device, 'web-desktop');
  assert.equal(operator?.claimedBy, 'user-1');
  assert.equal(guestTitle(operator!), 'Operator (Ada)');
  assert.equal(guestTitle({ ...operator!, claimedName: null }), 'Operator');
  assert.equal(guestTitle(guest!), 'Guest guest-99');
  assert.equal(guest?.operator, false);
  assert.deepEqual(
    visibleGuests([operator!, guest!], false).map((row) => row.guestKey),
    ['guest-999999'],
  );
  assert.equal(visibleGuests([operator!, guest!], true).length, 2);
  assert.deepEqual(parseGuests({ not: 'a list' }), []);
});

test('a detail keeps sessions, computes duration, sorts newest first, and summarizes actions', () => {
  const detail = parseGuest({
    summary: {
      guest_key: 'g1',
      first_seen_at: '2026-11-12T15:00:00Z',
      last_seen_at: '2026-11-12T16:10:00Z',
      sessions: 2,
      listings_viewed: 1,
      operator: false,
    },
    sessions: [
      {
        started_at: '2026-11-12T15:00:00Z',
        events: [
          {
            id: 'e1',
            at: '2026-11-12T15:00:00Z',
            kind: 'impression',
            surface: 'buy',
            listing_id: 'l1',
            brand: 'Omega',
            model: 'Speedmaster',
            dealer_name: 'Vault',
            price_cents: 1250000,
            currency: 'USD',
            thumb_path: 'photos/l1.jpg',
          },
        ],
      },
      {
        started_at: '2026-11-12T16:00:00Z',
        events: [
          {
            id: 'e2',
            at: '2026-11-12T16:00:00Z',
            kind: 'dealer_click',
            surface: 'buy',
            listing_id: 'l1',
            brand: 'Omega',
            model: 'Speedmaster',
            dealer_name: 'Vault',
            price_cents: 1250000,
            currency: 'USD',
          },
          {
            id: 'e3',
            at: '2026-11-12T16:02:30Z',
            kind: 'pass',
            surface: 'detail',
            dwell_ms: 4000,
            photo_index: 2,
            filter: { query: 'speedmaster' },
            listing_id: 'l1',
            brand: 'Omega',
            model: 'Speedmaster',
            dealer_name: 'Vault',
            price_cents: 1250000,
            currency: 'USD',
          },
        ],
      },
    ],
  });

  assert.equal(detail.summary.guestKey, 'g1');
  assert.equal(detail.summary.sessions, 2);
  const ordered = sessionsNewestFirst(detail.sessions);
  assert.equal(ordered[0]?.startedAt, '2026-11-12T16:00:00Z');
  assert.equal(ordered[0]?.durationMs, 150_000);
  const summary = summarizeSession(ordered[0]!);
  assert.equal(summary.eventCount, 2);
  assert.deepEqual(summary.surfaces, ['Buy', 'Listing']);
  assert.deepEqual(summary.dealers, ['Vault']);
  assert.equal(ordered[0]?.events[1]?.filter, '"speedmaster"');
});
