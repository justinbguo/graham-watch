import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';

import { secureStorage } from '@/lib/secureStorage';

import { fetchFeedWatches, type FeedWatch } from './feed';

const SAVED_KEY = 'graham.saved';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let savedIds: readonly string[] = [];
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function parse(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((id): id is string => typeof id === 'string' && UUID.test(id)))];
  } catch {
    return [];
  }
}

function load(): Promise<void> {
  loading ??= secureStorage
    .getItem(SAVED_KEY)
    .then((raw) => {
      savedIds = parse(raw);
    })
    .catch(() => undefined)
    .finally(() => {
      loaded = true;
      emit();
    });
  return loading;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void load();
  return () => {
    listeners.delete(listener);
  };
}

const readIds = () => savedIds;
const readLoaded = () => loaded;

export async function toggleSaved(id: string): Promise<void> {
  await load();
  savedIds = savedIds.includes(id) ? savedIds.filter((saved) => saved !== id) : [id, ...savedIds];
  emit();
  await secureStorage.setItem(SAVED_KEY, JSON.stringify(savedIds)).catch(() => undefined);
}

export function useIsSaved(id: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => savedIds.includes(id),
    () => false,
  );
}

export function useSavedWatches() {
  const ids = useSyncExternalStore(subscribe, readIds, readIds);
  const ready = useSyncExternalStore(subscribe, readLoaded, () => false);
  const query = useQuery({
    queryKey: ['saved', ids],
    queryFn: () => fetchFeedWatches(ids),
    placeholderData: keepPreviousData,
    enabled: ready,
  });
  const watches = useMemo(() => {
    const byId = new Map((query.data ?? []).map((watch) => [watch.id, watch]));
    return ids.map((id) => byId.get(id)).filter((watch): watch is FeedWatch => watch != null);
  }, [ids, query.data]);
  return { watches, isPending: query.isPending, isError: query.isError, refetch: query.refetch };
}
