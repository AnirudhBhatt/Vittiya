import { useEffect, useRef, useState } from 'react';
import { SYNCED_KEYS, schedulePush } from '../lib/sync';

/** useState that is mirrored to localStorage so user data survives reloads. */
export function usePersistentState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });

  const first = useRef(true);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage full or disabled */
    }
    // Upload user data on real changes (not on the initial read).
    if (first.current) first.current = false;
    else if (key in SYNCED_KEYS) schedulePush();
  }, [key, value]);

  return [value, setValue] as const;
}
