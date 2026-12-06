/** Carries out the actions the agent asked for (open screens, paper orders, watchlist, theme, scenarios). */
import type { AppAction } from '../services/api';
import { placeOrder } from './paper';
import { logHistory, schedulePush } from './sync';

export interface AppHandlers {
  navigate: (tab: string) => void;
  selectStock: (symbol: string) => void;
  setTheme: (theme: 'dark' | 'light') => void;
  simulate: (scenario: string) => void;
}

function updateWatchlist(symbol: string, action: 'add' | 'remove'): string {
  const key = 'vittiya_watchlist';
  let list: string[] = [];
  try {
    list = JSON.parse(localStorage.getItem(key) || '[]');
  } catch {
    list = [];
  }
  const has = list.includes(symbol);
  if (action === 'add' && !has) list = [...list, symbol];
  if (action === 'remove' && has) list = list.filter((s) => s !== symbol);
  localStorage.setItem(key, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent('vittiya-store', { detail: { key } }));
  schedulePush();
  if (action === 'add') logHistory('watchlist', `Added ${symbol} to watchlist`, { symbol });
  return action === 'add' ? (has ? `${symbol} is already on your watchlist.` : `Added ${symbol} to your watchlist.`) : `Removed ${symbol} from your watchlist.`;
}

/**
 * Runs the actions in order. Returns confirmations worth saying or showing:
 * paper orders and watchlist changes report their real outcome.
 */
export async function runActions(actions: AppAction[] | undefined, h: AppHandlers): Promise<{ ok: boolean; text: string }[]> {
  const out: { ok: boolean; text: string }[] = [];
  for (const a of actions ?? []) {
    try {
      switch (a.type) {
        case 'open_tab':
          h.navigate(a.tab);
          break;
        case 'open_stock':
          h.selectStock(a.symbol);
          break;
        case 'set_theme':
          h.setTheme(a.theme);
          break;
        case 'run_scenario':
          h.simulate(a.scenario);
          break;
        case 'watchlist':
          out.push({ ok: true, text: updateWatchlist(a.symbol, a.action) });
          break;
        case 'paper_order': {
          const r = await placeOrder(a.symbol, a.side, a.qty);
          out.push({ ok: true, text: r.message });
          break;
        }
      }
    } catch (e) {
      out.push({ ok: false, text: e instanceof Error ? e.message : 'That action failed.' });
    }
  }
  return out;
}
