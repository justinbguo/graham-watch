import { useEffect, useState } from 'react';

import {
  guestTitle,
  parseGuest,
  parseGuests,
  sessionsNewestFirst,
  summarizeSession,
  visibleGuests,
  type Guest,
  type GuestDetail,
  type GuestEvent,
  type GuestSession,
} from './guestsModel';
import { formatPrice, photoUrl } from './importer';
import { supabase } from './supabase';
import { formatDuration, formatPacific } from './time';

export function Guests() {
  const [guests, setGuests] = useState<Guest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showOperators, setShowOperators] = useState(false);
  const [openedGuestKey, setOpenedGuestKey] = useState<string | null>(null);
  const [openedSessionId, setOpenedSessionId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ key: string; detail: GuestDetail } | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    void supabase.rpc('operator_guests').then(({ data, error: failed }) => {
      if (!live) return;
      setError(failed?.message ?? null);
      setGuests(parseGuests(data));
    });
    return () => {
      live = false;
    };
  }, [reload]);

  useEffect(() => {
    if (!openedGuestKey) return;
    const key = openedGuestKey;
    let live = true;
    void supabase
      .rpc('operator_guest', { p_guest_key: key, p_limit: 2000 })
      .then(({ data, error: failed }) => {
        if (!live) return;
        setDetailError(failed?.message ?? null);
        if (data) {
          const detail = parseGuest(data);
          setLoaded({ key, detail });
          const newest = sessionsNewestFirst(detail.sessions)[0] ?? null;
          setOpenedSessionId((current) =>
            current && detail.sessions.some((session) => session.id === current)
              ? current
              : (newest?.id ?? null),
          );
        }
      });
    return () => {
      live = false;
    };
  }, [openedGuestKey, reload]);

  const shown = guests ? visibleGuests(guests, showOperators) : [];
  const detail = openedGuestKey && loaded?.key === openedGuestKey ? loaded.detail : null;
  const sessions = detail ? sessionsNewestFirst(detail.sessions) : [];
  const selectedSession = sessions.find((session) => session.id === openedSessionId) ?? sessions[0] ?? null;

  const claim = (guestKey: string) => {
    setClaiming(guestKey);
    setError(null);
    void supabase.rpc('operator_claim_guest', { p_guest_key: guestKey }).then(({ error: failed }) => {
      setClaiming(null);
      if (failed) {
        setError(failed.message);
        return;
      }
      setReload((current) => current + 1);
    });
  };

  return (
    <section>
      <header className="toolbar">
        <h1>Guests</h1>
        <span className="muted small">
          {guests ? `${shown.length} ${shown.length === 1 ? 'guest' : 'guests'} · ` : ''}times in Pacific
        </span>
        <button
          className={showOperators ? 'tab on' : 'tab'}
          type="button"
          onClick={() => setShowOperators((current) => !current)}>
          Show operators
        </button>
      </header>

      {error ? <p className="error">{error}</p> : null}

      {guests === null ? (
        <p className="muted">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="muted">{guests.length === 0 ? 'No guests yet.' : 'No guests to show.'}</p>
      ) : (
        <div className="table-card scroller">
          <table>
            <thead>
              <tr>
                <th>Guest</th>
                <th>Last seen</th>
                <th>First seen</th>
                <th className="num">Sessions</th>
                <th className="num">Dealer clicks</th>
                <th className="num">Viewed</th>
                <th>Dealers</th>
                <th>Brands</th>
                <th>Country</th>
                <th>Device</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((guest) => {
                const selected = openedGuestKey === guest.guestKey;
                return (
                  <tr
                    key={guest.guestKey}
                    className={selected ? 'row-selected clickable' : 'clickable'}
                    onClick={() => {
                      setOpenedGuestKey(guest.guestKey);
                      setOpenedSessionId(null);
                    }}>
                    <td>
                      <strong>{guestTitle(guest)}</strong>
                      <div className="muted small">{guest.guestKey.slice(0, 8)}</div>
                    </td>
                    <td>{formatPacific(guest.lastSeenAt, 'dateTime')}</td>
                    <td>{formatPacific(guest.firstSeenAt, 'date')}</td>
                    <td className="num">{guest.sessions}</td>
                    <td className="num">{guest.dealerClicks}</td>
                    <td className="num">{guest.listingsViewed}</td>
                    <td>{named(guest.dealers)}</td>
                    <td>{named(guest.brands)}</td>
                    <td>{guest.country ?? '—'}</td>
                    <td>{guest.device ?? '—'}</td>
                    <td>
                      {guest.claimedBy ? (
                        <span className="badge">{guest.operator ? 'Operator' : 'Claimed'}</span>
                      ) : (
                        <button
                          className="ghost compact"
                          type="button"
                          disabled={claiming === guest.guestKey}
                          onClick={(event) => {
                            event.stopPropagation();
                            claim(guest.guestKey);
                          }}>
                          This is me
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="block">
        {!openedGuestKey ? (
          <p className="muted">Pick a guest above to inspect their sessions and full event logs.</p>
        ) : detailError ? (
          <p className="error">{detailError}</p>
        ) : !detail ? (
          <p className="muted">Loading sessions…</p>
        ) : (
          <GuestSessionsView
            guest={detail.summary}
            sessions={sessions}
            selectedSession={selectedSession}
            onSelectSession={setOpenedSessionId}
          />
        )}
      </div>
    </section>
  );
}

function GuestSessionsView({
  guest,
  sessions,
  selectedSession,
  onSelectSession,
}: {
  guest: Guest;
  sessions: GuestSession[];
  selectedSession: GuestSession | null;
  onSelectSession: (id: string) => void;
}) {
  return (
    <div className="inbox-split accounts-split">
      <aside className="inbox-rail accounts-rail" aria-label="Guest sessions">
        <div className="inbox-rail-head">
          <h2>{guestTitle(guest)}</h2>
          <span className="muted small">
            {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}
            {guest.country ? ` · ${guest.country}` : ''}
            {guest.device ? ` · ${guest.device}` : ''}
          </span>
        </div>
        {sessions.length === 0 ? (
          <p className="inbox-rail-empty muted small">No events recorded for this guest.</p>
        ) : (
          <ul className="inbox-conv-list">
            {sessions.map((session, index) => {
              const summary = summarizeSession(session);
              const active = selectedSession?.id === session.id;
              const sessionNumber = sessions.length - index;
              return (
                <li key={session.id}>
                  <button
                    type="button"
                    className={active ? 'session-item on' : 'session-item'}
                    onClick={() => onSelectSession(session.id)}>
                    <div className="session-item-top">
                      <strong>Session #{sessionNumber}</strong>
                      <span className="muted small">
                        {summary.eventCount} {summary.eventCount === 1 ? 'event' : 'events'}
                      </span>
                    </div>
                    <div className="small">{formatPacific(session.startedAt, 'dateTime')}</div>
                    <div className="muted small">
                      {session.durationMs > 0 ? formatDuration(session.durationMs) : 'Single moment'}
                      {summary.actions.length > 0
                        ? ` · ${summary.actions.map((item) => `${item.count} ${item.name}`).join(', ')}`
                        : ''}
                    </div>
                    {summary.dealers.length > 0 ? (
                      <div className="muted small oneline">{summary.dealers.join(', ')}</div>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      <div className="inbox-pane">
        {!selectedSession ? (
          <div className="inbox-pane-empty muted">Pick a session on the left to read its full log.</div>
        ) : (
          <SessionLog session={selectedSession} />
        )}
      </div>
    </div>
  );
}

function SessionLog({ session }: { session: GuestSession }) {
  const summary = summarizeSession(session);
  return (
    <div className="accounts-pane-body">
      <div className="inbox-pane-head">
        <div>
          <h2 className="inbox-pane-title">{formatPacific(session.startedAt, 'dateTime')}</h2>
          <p className="inbox-pane-sub muted small">
            {summary.eventCount} {summary.eventCount === 1 ? 'event' : 'events'}
            {session.durationMs > 0 ? ` · ${formatDuration(session.durationMs)} duration` : ''}
            {summary.surfaces.length > 0 ? ` · ${summary.surfaces.join(', ')}` : ''}
          </p>
        </div>
      </div>

      <ol className="timeline">
        {session.events.map((event) => (
          <GuestEventRow key={event.id} event={event} />
        ))}
      </ol>
    </div>
  );
}

function GuestEventRow({ event }: { event: GuestEvent }) {
  const src = event.thumbPath ? photoUrl(event.thumbPath) : event.thumbSourceUrl;
  const notes = [
    event.dwellMs == null ? null : `${Math.round(event.dwellMs / 1000)}s dwell`,
    event.photoIndex == null ? null : `photo #${event.photoIndex}`,
    event.filter,
  ].filter(Boolean);

  return (
    <li className="timeline-row">
      <span className="timeline-time muted small" title={formatPacific(event.at, 'dateTime')}>
        {formatPacific(event.at, 'time')}
      </span>
      <div className="min-0">
        <p className="small">
          <strong>{event.action}</strong>
          {event.surface ? <span className="muted"> · {event.surface}</span> : null}
        </p>
        {event.listingId ? (
          <div className="timeline-subject">
            {src ? (
              <img className="timeline-thumb" src={src} alt="" loading="lazy" />
            ) : (
              <span className="timeline-thumb thumb-gap" aria-hidden="true" />
            )}
            <span className="small oneline">
              {event.title ?? 'Watch no longer listed'}
              <span className="muted">
                {[event.title ? formatPrice(event.priceCents, event.currency) : null, event.dealerName]
                  .filter(Boolean)
                  .map((part) => ` · ${part}`)
                  .join('')}
              </span>
            </span>
          </div>
        ) : event.dealerName ? (
          <p className="small">{event.dealerName}</p>
        ) : null}
        {notes.length ? <p className="timeline-note muted small">{notes.join(' · ')}</p> : null}
      </div>
    </li>
  );
}

function named(items: { name: string; count: number }[]): string {
  if (!items.length) return '—';
  return items.map((item) => `${item.name} (${item.count})`).join(', ');
}
