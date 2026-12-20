import { useCallback, useSyncExternalStore } from 'react';

/** Recipes this browser has made. Stored locally: no account needed, and nothing leaves the device. */
export interface HistoryItem {
  id: string;
  title: string;
  filename: string;
  createdAt: string;
  saved: boolean;
  /** Small JPEG data URL of the finished dish, taken from the cook's own video. */
  thumb?: string;
}

const KEY = 'andaaz.history.v1';
const MAX_ITEMS = 50;
const listeners = new Set<() => void>();
let snapshot: HistoryItem[] = read();

function read(): HistoryItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? (raw as HistoryItem[]) : [];
  } catch {
    return [];
  }
}

function write(items: HistoryItem[]) {
  snapshot = items.slice(0, MAX_ITEMS);
  try {
    localStorage.setItem(KEY, JSON.stringify(snapshot));
  } catch {
    // Storage full or blocked (private mode): keep working in memory.
  }
  listeners.forEach((l) => l());
}

export function upsertHistory(item: Omit<HistoryItem, 'saved' | 'thumb'>) {
  const existing = snapshot.find((h) => h.id === item.id);
  const rest = snapshot.filter((h) => h.id !== item.id);
  write([{ ...item, saved: existing?.saved ?? false, thumb: existing?.thumb }, ...rest]);
}

export function setThumb(id: string, thumb: string) {
  write(snapshot.map((h) => (h.id === id ? { ...h, thumb } : h)));
}

export function toggleSaved(id: string) {
  write(snapshot.map((h) => (h.id === id ? { ...h, saved: !h.saved } : h)));
}

export function removeFromHistory(id: string) {
  write(snapshot.filter((h) => h.id !== id));
}

export function useHistory(): HistoryItem[] {
  return useSyncExternalStore(
    useCallback((cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    }, []),
    () => snapshot,
  );
}
