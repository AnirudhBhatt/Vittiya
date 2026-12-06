/**
 * Paper trading account: virtual cash, positions and an order log, saved with
 * the user's other data. Orders fill at the live quote (or the last traded
 * price when the market is closed) and pay approximate delivery charges.
 */
import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { logHistory, schedulePush } from './sync';

export const PAPER_KEY = 'vittiya_paper';
export const START_CASH = 1_000_000;
const MAX_TRADES = 1500;

export interface PaperPosition {
  qty: number;
  avg: number;
  name: string;
}

export interface PaperTrade {
  id: string;
  t: number;
  sym: string;
  name: string;
  side: 'BUY' | 'SELL';
  qty: number;
  price: number;
  charges: number;
  realized?: number;
  day_change_pct?: number;
  market_state?: string;
}

export interface PaperAccount {
  v: 1;
  start_cash: number;
  cash: number;
  started_at: number;
  positions: Record<string, PaperPosition>;
  trades: PaperTrade[];
}

export const newAccount = (): PaperAccount => ({
  v: 1,
  start_cash: START_CASH,
  cash: START_CASH,
  started_at: Date.now(),
  positions: {},
  trades: []
});

export function loadAccount(): PaperAccount {
  try {
    const raw = localStorage.getItem(PAPER_KEY);
    if (raw) {
      const a = JSON.parse(raw) as PaperAccount;
      if (a && typeof a.cash === 'number' && a.positions && Array.isArray(a.trades)) return a;
    }
  } catch {
    /* fall through to a fresh account */
  }
  return newAccount();
}

let listeners: ((a: PaperAccount) => void)[] = [];

export function saveAccount(a: PaperAccount) {
  localStorage.setItem(PAPER_KEY, JSON.stringify(a));
  listeners.forEach((l) => l(a));
  schedulePush();
}

/** Live view of the paper account, shared by the Paper Trading tab and voice commands. */
export function usePaperAccount() {
  const [acct, setAcct] = useState<PaperAccount>(loadAccount);
  useEffect(() => {
    const l = (a: PaperAccount) => setAcct(a);
    listeners.push(l);
    const onStorage = (e: StorageEvent) => e.key === PAPER_KEY && setAcct(loadAccount());
    window.addEventListener('storage', onStorage);
    return () => {
      listeners = listeners.filter((x) => x !== l);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return acct;
}

/**
 * Approximate equity delivery charges in India: STT 0.1% on both sides,
 * exchange fee 0.00297%, SEBI fee ₹10 per crore, 18% GST on fees, and stamp
 * duty 0.015% on buys. Zero brokerage, as with most discount brokers.
 */
export function estimateCharges(side: 'BUY' | 'SELL', value: number): number {
  const stt = value * 0.001;
  const exch = value * 0.0000297;
  const sebi = value * 0.000001;
  const gst = (exch + sebi) * 0.18;
  const stamp = side === 'BUY' ? value * 0.00015 : 0;
  return Math.round((stt + exch + sebi + gst + stamp) * 100) / 100;
}

const INDIAN = /\.(NS|BO)$/;

export interface OrderResult {
  trade: PaperTrade;
  message: string;
}

/** Places a market order at the live price. Throws with a readable message when it cannot fill. */
export async function placeOrder(symbol: string, side: 'BUY' | 'SELL', qty: number, name?: string): Promise<OrderResult> {
  const sym = symbol.trim().toUpperCase();
  const q = Math.floor(qty);
  if (!sym) throw new Error('Choose a stock first.');
  if (!Number.isFinite(q) || q <= 0) throw new Error('Quantity must be a whole number above zero.');
  const res = await api.quotes([sym]);
  const quote = res.quotes[sym];
  if (!quote || !quote.price) throw new Error(`No live price for ${sym} right now.`);
  if (!INDIAN.test(quote.yf_symbol)) throw new Error('Paper trading supports NSE and BSE stocks (priced in ₹).');

  const acct = loadAccount();
  const price = quote.price;
  const value = price * q;
  const charges = estimateCharges(side, value);
  const pos = acct.positions[sym];
  const label = name || pos?.name || sym;
  let realized: number | undefined;

  if (side === 'BUY') {
    if (value + charges > acct.cash) {
      throw new Error(`Not enough virtual cash: this needs ₹${(value + charges).toLocaleString('en-IN', { maximumFractionDigits: 0 })}, you have ₹${acct.cash.toLocaleString('en-IN', { maximumFractionDigits: 0 })}.`);
    }
    const held = pos?.qty ?? 0;
    const avg = held ? (held * pos!.avg + value) / (held + q) : price;
    acct.positions[sym] = { qty: held + q, avg: Math.round(avg * 100) / 100, name: label };
    acct.cash -= value + charges;
  } else {
    if (!pos || pos.qty < q) throw new Error(`You hold ${pos?.qty ?? 0} ${sym} in the paper account, so you cannot sell ${q}.`);
    realized = Math.round(((price - pos.avg) * q - charges) * 100) / 100;
    const left = pos.qty - q;
    if (left > 0) acct.positions[sym] = { ...pos, qty: left };
    else delete acct.positions[sym];
    acct.cash += value - charges;
  }
  acct.cash = Math.round(acct.cash * 100) / 100;

  const trade: PaperTrade = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    t: Date.now(),
    sym,
    name: label,
    side,
    qty: q,
    price,
    charges,
    realized,
    day_change_pct: quote.change_pct,
    market_state: quote.market_state
  };
  acct.trades = [...acct.trades, trade].slice(-MAX_TRADES);
  saveAccount(acct);
  logHistory('paper_trade', `${side === 'BUY' ? 'Bought' : 'Sold'} ${q} ${sym} at ₹${price} (paper)`, { sym, side, qty: q, price });

  const verb = side === 'BUY' ? 'Bought' : 'Sold';
  const closed = quote.market_state !== 'OPEN' ? ' The market is closed, so it filled at the last traded price.' : '';
  const pnl = realized != null ? ` Realised ${realized >= 0 ? 'profit' : 'loss'} of ₹${Math.abs(realized).toLocaleString('en-IN', { maximumFractionDigits: 0 })}.` : '';
  return { trade, message: `${verb} ${q} ${label} at ₹${price.toLocaleString('en-IN')} in your paper account.${pnl}${closed}` };
}

export function resetAccount() {
  saveAccount(newAccount());
}
