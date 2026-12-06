/**
 * Saves the user's own data (watchlist, holdings, tracked IPOs, SIP plans) and
 * activity history to the backend under a random sync code, so it survives a
 * cleared browser and can be restored on another device. Market data is never
 * stored: quotes, charts and news are always fetched live.
 */
import { api } from '../services/api';

const CODE_KEY = 'vittiya_sync_code';
const SYNCED_AT_KEY = 'vittiya_synced_at';

/** localStorage key → field name in the stored document. */
export const SYNCED_KEYS: Record<string, string> = {
  vittiya_watchlist: 'watchlist',
  vittiya_holdings: 'holdings',
  vittiya_applied_ipos: 'applied_ipos',
  vittiya_sip_plans: 'sip_plans',
  vittiya_paper: 'paper'
};

const CODE_RE = /^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/;

function randomCode(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const s = Array.from(bytes, (b) => chars[b % chars.length]).join('');
  return s.match(/.{4}/g)!.join('-');
}

export function getSyncCode(): string {
  let code = localStorage.getItem(CODE_KEY);
  if (!code || !CODE_RE.test(code)) {
    code = randomCode();
    localStorage.setItem(CODE_KEY, code);
  }
  return code;
}

export const isValidSyncCode = (code: string) => CODE_RE.test(code.trim().toLowerCase());

function collect(): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [lsKey, field] of Object.entries(SYNCED_KEYS)) {
    const raw = localStorage.getItem(lsKey);
    if (raw) {
      try {
        data[field] = JSON.parse(raw);
      } catch {
        /* skip unreadable values */
      }
    }
  }
  return data;
}

function apply(data: Record<string, unknown>) {
  for (const [lsKey, field] of Object.entries(SYNCED_KEYS)) {
    if (field in data) localStorage.setItem(lsKey, JSON.stringify(data[field]));
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
let listeners: ((s: SyncStatus) => void)[] = [];
export type SyncStatus = { state: 'idle' | 'saving' | 'saved' | 'offline'; at?: number };
let status: SyncStatus = { state: 'idle' };

function setStatus(s: SyncStatus) {
  status = s;
  listeners.forEach((l) => l(s));
}

export function onSyncStatus(l: (s: SyncStatus) => void) {
  listeners.push(l);
  l(status);
  return () => {
    listeners = listeners.filter((x) => x !== l);
  };
}

/** Debounced upload of the synced keys. */
export function schedulePush() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    setStatus({ state: 'saving' });
    try {
      const res = await api.putState(getSyncCode(), collect());
      localStorage.setItem(SYNCED_AT_KEY, String(res.updated_at));
      setStatus({ state: 'saved', at: res.updated_at });
    } catch {
      setStatus({ state: 'offline' });
    }
  }, 1200);
}

/**
 * Called once before the app renders: if the server copy is newer than this
 * browser's last sync, use it; if the server has nothing yet, upload ours.
 */
export async function pullState(timeoutMs = 2500): Promise<void> {
  const code = getSyncCode();
  const task = (async () => {
    try {
      const remote = await api.getState(code);
      if (!remote.data) {
        if (Object.keys(collect()).length) schedulePush();
        setStatus({ state: 'idle' });
        return;
      }
      const localAt = Number(localStorage.getItem(SYNCED_AT_KEY) || 0);
      if (remote.updated_at > localAt) {
        apply(remote.data);
        localStorage.setItem(SYNCED_AT_KEY, String(remote.updated_at));
      }
      setStatus({ state: 'saved', at: remote.updated_at });
    } catch {
      setStatus({ state: 'offline' });
    }
  })();
  await Promise.race([task, new Promise((r) => setTimeout(r, timeoutMs))]);
}

/** Switch this browser to another sync code and load that code's data. */
export async function switchSyncCode(code: string): Promise<boolean> {
  const c = code.trim().toLowerCase();
  if (!isValidSyncCode(c)) return false;
  const remote = await api.getState(c);
  if (!remote.data) throw new Error('No saved data for this code');
  localStorage.setItem(CODE_KEY, c);
  apply(remote.data);
  localStorage.setItem(SYNCED_AT_KEY, String(remote.updated_at));
  return true;
}

export type HistoryKind = 'simulation' | 'stress_test' | 'question' | 'ipo_tracked' | 'watchlist' | 'sip_plan' | 'holding' | 'paper_trade';

/** Fire-and-forget activity log entry. */
export function logHistory(kind: HistoryKind, title: string, detail?: Record<string, unknown>) {
  api.addHistory(getSyncCode(), { kind, title: title.slice(0, 380), detail }).catch(() => {
    /* history is best-effort */
  });
}
