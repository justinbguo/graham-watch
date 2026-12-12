import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';

import { Activity } from './Activity';
import { AddShops } from './AddShops';
import { Dealers } from './Dealers';
import { Guests } from './Guests';
import { Refreshes } from './Refreshes';
import { SignIn } from './SignIn';
import { supabase, target } from './supabase';

const SCREENS = {
  dealers: 'Dealers',
  refreshes: 'Refreshes',
  guests: 'Guests',
  activity: 'Activity',
  add: 'Add shops',
} as const;

type Screen = keyof typeof SCREENS;

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [access, setAccess] = useState<{ userId: string; ok: boolean } | null>(null);
  const [screen, setScreen] = useState<Screen>('dealers');

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;
    const userId = session.user.id;
    let live = true;
    void supabase.rpc('is_operator').then(({ data }) => {
      if (live) setAccess({ userId, ok: data === true });
    });
    return () => {
      live = false;
    };
  }, [session]);

  if (!ready) return <main className="centered"><p className="muted">Loading…</p></main>;
  if (!session) return <SignIn />;

  const checked = access?.userId === session.user.id ? access : null;

  if (!checked) {
    return <main className="centered"><p className="muted">Checking access…</p></main>;
  }

  if (!checked.ok) {
    return (
      <main className="centered">
        <div className="panel narrow">
          <h1>Not an operator</h1>
          <p className="muted">
            {session.user.email} is signed in but cannot approve shops. Grant it with:
          </p>
          <pre>npm run dealers -- operator {session.user.email}</pre>
          <button className="ghost compact" onClick={() => void supabase.auth.signOut()}>
            Sign out
          </button>
        </div>
      </main>
    );
  }

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          Graham <span className="muted">Operator</span>
        </div>
        <span
          className={target.isLocal ? 'badge' : 'badge live'}
          title={target.url}>
          {target.isLocal ? 'local' : 'production'}
        </span>
        <nav className="tabs">
          {Object.entries(SCREENS).map(([key, label]) => (
            <button
              key={key}
              className={screen === key ? 'tab on' : 'tab'}
              onClick={() => setScreen(key as Screen)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="who">
          <span className="muted small">{session.user.email}</span>
          <button className="ghost compact" onClick={() => void supabase.auth.signOut()}>
            Sign out
          </button>
        </div>
      </header>

      <main className="body">
        {screen === 'refreshes' ? (
          <Refreshes />
        ) : screen === 'guests' ? (
          <Guests />
        ) : screen === 'activity' ? (
          <Activity />
        ) : screen === 'dealers' ? (
          <Dealers onOpenRefreshes={() => setScreen('refreshes')} />
        ) : (
          <AddShops onAdded={() => setScreen('dealers')} />
        )}
      </main>
    </div>
  );
}
