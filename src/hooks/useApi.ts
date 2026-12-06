import { useCallback, useEffect, useRef, useState } from 'react';

interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  updatedAt: number | null;
  reload: () => void;
}

/**
 * Fetches `loader` on mount, whenever `deps` change, and every `intervalMs`
 * (polling pauses while the tab is hidden). Keeps the last good data on error.
 */
export function useApi<T>(loader: () => Promise<T>, deps: unknown[] = [], intervalMs?: number): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const seq = useRef(0);

  const run = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    try {
      const res = await loaderRef.current();
      if (id !== seq.current) return;
      setData(res);
      setError(null);
      setUpdatedAt(Date.now());
    } catch (e) {
      if (id !== seq.current) return;
      setError((e as Error).message || 'Request failed');
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, []);

  // Callers pass their own dependency list; serialise it so the effect re-runs only when values change.
  const key = JSON.stringify(deps);
  useEffect(() => {
    setData(null);
    run();
    if (!intervalMs) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') run();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [key, intervalMs, run]);

  return { data, error, loading, updatedAt, reload: run };
}
