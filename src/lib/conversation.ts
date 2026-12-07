/**
 * One conversation shared by the chat screen and the voice assistant, kept in
 * this browser. Whatever you ask by voice shows up in the chat and the other
 * way round, so follow-ups such as "and TCS?" or "compare them" work across both.
 */
import type { AgentStep, AgentTeam } from '../services/api';

export const CHAT_KEY = 'vittiya_chat';
/** Messages kept on this device. */
const MAX_STORED = 80;
/** Messages sent with each question; the server keeps the latest word for word and summarises the rest. */
const MAX_SENT = 24;

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  time: number;
  tab?: string | null;
  tabName?: string | null;
  symbol?: string;
  tools?: string[];
  steps?: AgentStep[];
  elapsed?: number;
  notice?: string;
  error?: boolean;
  /** Spoken in the voice assistant rather than typed. */
  voice?: boolean;
  team?: AgentTeam;
}

export const WELCOME: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  content:
    'Hi! I answer with **live data**: quotes for NSE/BSE and global markets, analysed news, IPOs, macro "what-if" scenarios through the causal engine, and SIP/EMI maths.\n\nAsk follow-ups naturally ("and TCS?", "compare them"), by typing here or by voice: both share this conversation.',
  time: Date.now()
};

export function readChat(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(CHAT_KEY);
    const list = raw ? (JSON.parse(raw) as ChatMessage[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Saves the conversation and tells any open chat screen to refresh. */
export function writeChat(list: ChatMessage[]) {
  try {
    localStorage.setItem(CHAT_KEY, JSON.stringify(trimChat(list)));
  } catch {
    /* storage full or disabled */
  }
  window.dispatchEvent(new CustomEvent('vittiya-store', { detail: { key: CHAT_KEY } }));
}

export const trimChat = (list: ChatMessage[]) => (list.length > MAX_STORED ? list.slice(-MAX_STORED) : list);

/** The turns to send with a question: real questions and answers only, newest last. */
export function toApiHistory(list: ChatMessage[]): { role: 'user' | 'assistant'; content: string }[] {
  return list
    .filter((m) => m.id !== 'welcome' && !m.error && m.content.trim())
    .slice(-MAX_SENT)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 3900) }));
}

/** How many earlier exchanges a new question will build on. */
export const contextSize = (list: ChatMessage[]) => list.filter((m) => m.id !== 'welcome' && !m.error && m.role === 'user').length;

export const newId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
