# VITTIYA API Reference

The VITTIYA backend is a FastAPI service (`backend/`). In production it runs on Vercel as a Python function behind the same domain as the web app, so every route is under `https://vittiya.vercel.app/api/...`. Locally it runs on `http://localhost:8000` and Vite forwards `/api` to it.

All responses are JSON unless stated otherwise. Market data is always fetched live from its source; nothing market-related is stored in the database.

---

## 1. Data sources

| Data | Source | Used by |
| :--- | :--- | :--- |
| Quotes, intraday sparklines, OHLCV candles, symbol search | Yahoo Finance public chart, spark and search endpoints (server side, no browser proxies) | quotes, stock, candles, overview, commodities, FX, heatmaps, screens |
| Every NSE and BSE stock with last session price, volume and turnover | NSE securities lists, NSE and BSE bhavcopies | universe, heatmap tile sizes, agent screener |
| Every US-listed stock | NASDAQ Trader symbol directory | universe |
| Index members and sectors | NSE Indices constituent CSVs (Nifty 50, Next 50, Midcap 150, Bank, IT) | stock heatmap, screens |
| News | Economic Times, Moneycontrol, Mint, NDTV Profit RSS and topic searches on Google News RSS | news, causal live scenarios, agent |
| IPOs and grey market premium | IPO Guru developer API (free key) | ipos |
| Reference summaries | Wikipedia REST API | agent web reference tool |
| Language model, speech to text, text to speech | Groq API (free tier): `openai/gpt-oss-120b` drafts with backups, `qwen/qwen3.8-27b` cross-checks, `whisper-large-v3-turbo`, `canopylabs/orpheus-v1-english` | chat, voice |
| User data | Postgres (Neon free tier) or a local SQLite file | state, history |

---

## 2. Conventions

**Caching.** Each source is called through a short in-memory cache so that repeated requests stay within the source's rate limits. Public GET responses also carry a CDN cache header:

| Path | Edge cache (seconds) |
| :--- | :--- |
| `/api/ipos` | 600, served stale for up to an hour while refreshing |
| `/api/universe`, `/api/search`, `/api/screens` | 600 |
| `/api/news`, `/api/causal/live` | 120 |
| `/api/heatmap/stocks`, `/api/heatmap/world` | 45 |
| `/api/stock/*`, `/api/candles/*` | 30 |
| everything else public | 15 |
| `/api/state`, `/api/history`, `/api/paper`, `/api/voice`, `/api/chat`, `/api/simulate`, `/api/portfolio`, `/api/health` | not cached |

**Errors.** When an upstream source fails the route returns `502` with a `detail` message naming the source. The app shows such data as unavailable; it never substitutes sample values.

**Rate limits (per IP, per minute).** chat 15, stress test 20, speech to text 30, text to speech 40, paper review 30, history writes 40, state 60. Over the limit the route returns `429`.

**Symbols.** NSE symbols can be given plain (`RELIANCE`) or with a suffix (`RELIANCE.NS`, `500325.BO`). Aliases such as `NIFTY`, `SENSEX`, `BANKNIFTY`, `MIDCPNIFTY`, `GOLD`, `BRENT` and `USDINR` map to their Yahoo symbols in `backend/symbols.py`.

**Market state.** Quotes include `market_state`: `OPEN` only during the venue's session (NSE 09:15 to 15:30 IST on weekdays, NYSE 09:30 to 16:00 New York time, and so on) and only if the last trade is less than 45 minutes old, so holidays and halts read as `CLOSED`.

---

## 3. Endpoints

### Health

`GET /api/health` returns `status`, `time`, the configured language model (`llm`), the model that cross-checks its answers (`reviewer`), whether the IPO feed is connected and which state store is in use.

### Quotes and stocks

| Route | Description |
| :--- | :--- |
| `GET /api/quotes?symbols=RELIANCE,TCS,NIFTY` | Batched quotes (20 symbols per upstream call). Each quote: `price`, `prev_close`, `change`, `change_pct`, `change_pct_str`, `sparkline` (15-minute closes today), `last_trade`, `market_state`, `stale`. |
| `GET /api/ticker-strip` | Header ticker items with NSE and US session status and the next open time. |
| `GET /api/stock/{symbol}` | Detail and statistics: price, day and 52-week range, returns for 1W to 5Y, annualised volatility, dividends, currency. |
| `GET /api/candles/{symbol}?tf=1D` | OHLCV candles. `tf` is `1D` (5-minute bars), `1W` (30-minute), `1M`, `3M`, `6M`, `1Y` (daily) or `5Y` (weekly). |
| `GET /api/search?q=infosys` | Symbol search across NSE, BSE and US listings. |
| `GET /api/markets/overview` | Indices, Nifty 50 constituents, gainers and losers, sector performance and breadth. |
| `GET /api/universe?market=india&q=&exchange=all&industry=&sort=turnover&order=desc&page=1&size=50` | Every listed stock. `market` is `india` or `us`; `exchange` is `all`, `NSE`, `BSE` or `SME` (India) or `NASDAQ`, `NYSE` and others (US); `sort` is `turnover`, `change`, `volume`, `price`, `symbol`, `name` or `listed`. Returns the page plus breadth statistics and the industry list. |

### Commodities, currencies and heatmaps

| Route | Description |
| :--- | :--- |
| `GET /api/commodities` | Energy, metals and agricultural futures with session ranges. |
| `GET /api/fx` | Rupee cross rates. |
| `GET /api/heatmap` | Benchmark index quote for each country on the world map. |
| `GET /api/heatmap/stocks?index=nifty50` | Stock heatmap. `index` is `nifty50`, `next50`, `midcap150`, `bank` or `it`. Returns `items` (symbol, name, sector, price, `change_pct`, `value_traded` in ₹ crore from the latest session, intraday `sparkline`), `sectors` (traded-value weighted change, advancers, decliners), `advancers`, `decliners`, `unchanged`, `market_state`, `session_date` and the source note. |
| `GET /api/heatmap/world` | World heatmap of about 37 major indices (S&P 500, Nasdaq, FTSE 100, DAX, Nikkei 225, Hang Seng, Nifty 50, Tadawul, JSE and others). Same shape as the stock heatmap: `items` carry `symbol` (short label), `ticker` (Yahoo symbol), `name` (index and country), `sector` (region), `price`, `change_pct`, `sparkline`, `market_state` and a `note`; `sectors` are regions with the simple average move. Also `open_count` (indices trading now). An index with no live quote is left out rather than shown as unchanged. |

### Technical screens

`GET /api/screens` scans the Nifty 50, Nifty Next 50 and Nifty Midcap 150 members (about 250 stocks) and returns:

- `screens`: the eleven screens with `key`, `title`, `tone` (`bullish`, `bearish` or `neutral`), `desc` and the live `count`.
- `rows`: one entry per stock with `price`, `change_pct`, `rsi`, `macd`, `macd_signal`, `high_20d`, `low_20d`, `high_52w`, `low_52w`, `volume`, `vol_ratio`, `sma50`, `sma200`, `closes` (last 60) and `screens` (the keys the stock matches).
- `scanned`, `universe_size`, `as_of`, `market_state`, `method` and `source`.

Screen keys: `breakout_20d`, `breakdown_20d`, `macd_bull`, `macd_bear`, `rsi_oversold`, `rsi_overbought`, `high_52w`, `low_52w`, `volume_shockers`, `golden_cross`, `death_cross`. The rules are in [ALGORITHMS.md](ALGORITHMS.md).

### News

| Route | Description |
| :--- | :--- |
| `GET /api/news?category=ALL&scope=ALL&limit=60` | Analysed feed. Each article: `title`, `summary`, `link`, `source`, `published`, `category`, `scope` (`Local (India)`, `Global` or `Glocal`), `impactSeverity`, `sentimentScore` (-100 to 100), `sentimentLabel`, `firstOrder`, `secondOrder`, `thirdOrder`, `affectedSectors`, `relatedStocks`. Also returns the market mood. |
| `GET /api/news/search?q=adani&limit=12` | Live search through Google News RSS with the same analysis. |

### IPOs

`GET /api/ipos` returns every Mainboard and SME issue (open, upcoming, closed and listed) with price band, lot size, dates, GMP, subscription and listing gains, plus the required attribution to IPO Guru and `as_of` (when the feed was fetched). The free plan allows 10 calls a day, so the latest response is kept as one shared snapshot in the database and refreshed every three hours; `stale: true` with a `notice` means a newer copy could not be fetched and says why. If the provider refuses and there is no snapshot yet, `source` is `unavailable` with a `notice` (for example when the daily limit resets). Without `IPOGURU_API_KEY` it reports that the feed is not connected.

### Causal engine

| Route | Description |
| :--- | :--- |
| `POST /api/simulate` | Body `{"query": "crude spikes to $110"}` or `{"shocks": [{"node": "crude", "direction": 1, "magnitude": 1.5}]}`. Returns the parsed triggers, every reached node with its impact, hops and lag, sector and stock impacts, the impact, risk, opportunity and confidence scores, live anchor prices and the formulas used. |
| `GET /api/causal/graph` | Node and edge definitions (51 nodes, 79 weighted edges). |
| `GET /api/causal/live` | Scenarios built from the most market-moving headlines of the day. |
| `POST /api/portfolio/stress` | Body `{"holdings": [{"symbol": "TCS", "qty": 10, "avg_price": 3500}], "scenario": "rupee falls 5%"}` (up to 25 holdings). Returns the estimated move per holding from its sector link and its 1-year beta to the Nifty 50, and the portfolio total. |

### Assistant and voice

| Route | Description |
| :--- | :--- |
| `POST /api/chat` | Body `{"messages": [{"role": "user", "content": "..."}, ...], "code": "<sync code, optional>", "voice": false}`. Send the conversation so far, oldest first (up to 30 messages; the app sends the latest 24): the latest turns are used word for word and older ones as a short summary, so follow-ups resolve. Returns `reply` (markdown with sources), `steps` (tools run, plus the cross-check), `tools_used`, `tab` and `tabName` (the screen to open), `actions` (app actions for the client to carry out: open a tab or stock, place a paper order, edit the watchlist, run a scenario, switch theme), `team` (`drafter`, `reviewer` and `verdict`: `ok`, `revised`, `kept` or `unavailable`), `model`, `models_skipped` (models passed over, with the reason, such as being low on tokens this minute) and `usage` (per model call: the estimated and actual prompt tokens, cached tokens and reply tokens). With `voice: true` the reply is short and spoken-style. |
| `POST /api/voice/transcribe?lang=en` | Raw audio body (webm, ogg, mp4 or wav, up to 8 MB, content type set to the audio type). Returns `{"text": "..."}`, leaving out segments Whisper marks as probably not speech. |
| `POST /api/voice/speak` | Body `{"text": "...", "voice": "hannah"}` (up to 400 characters; voices `hannah`, `diana`, `autumn`, `troy`, `daniel`, `austin`). Returns `audio/wav`. The client falls back to the browser's own speech when this is unavailable. |

### Paper trading

`POST /api/paper/review` with body `{"paper": <account>}` (the account the app keeps in local storage and syncs) returns the performance and behaviour report: equity, total return, realised and unrealised P&L, charges, win rate, payoff ratio, profit factor, holding periods, concentration, return against the Nifty 50, habits, a 0 to 100 score with a grade, strengths and improvements.

### User data

A sync code (`xxxx-xxxx-xxxx-xxxx`, lowercase letters and digits) identifies a user's saved data without an account.

| Route | Description |
| :--- | :--- |
| `GET /api/state/{code}` | Saved `watchlist`, `holdings`, `applied_ipos`, `sip_plans` and `paper` (up to 384 KB). |
| `PUT /api/state/{code}` | Body `{"data": {...}}`; only the keys above are kept. |
| `GET /api/history/{code}` | Activity history. |
| `POST /api/history/{code}` | Adds an event of kind `simulation`, `stress_test`, `question`, `ipo_tracked`, `watchlist`, `sip_plan`, `holding` or `paper_trade`. |
| `DELETE /api/history/{code}` | Clears the history. |

---

## 4. Environment variables

| Variable | Purpose |
| :--- | :--- |
| `GROQ_API_KEY` | Language model, speech to text and natural voice. Without it the assistant answers from live tools and the browser's speech is used. |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Any other OpenAI-compatible provider. |
| `LLM_REVIEW_MODEL`, `LLM_REVIEW` | Optional: the model that cross-checks answers, or `LLM_REVIEW=off` to skip the check. |
| `IPOGURU_API_KEY` | IPO and GMP feed (free plan: 1 call a minute, 10 a day). |
| `DATABASE_URL` | Postgres for user data (SQLite locally when unset). |
| `ALLOWED_ORIGINS` | Extra browser origins when the API is hosted separately. |
| `VITE_API_BASE_URL` | Frontend setting for a separately hosted API. |

---

## 5. Code map

| File | Routes or role |
| :--- | :--- |
| `backend/main.py` | All routes, CORS, gzip, CDN headers, rate limits |
| `backend/market.py` | Quotes, candles, stock detail, search, sessions |
| `backend/symbols.py` | Symbol aliases and index, commodity and FX lists |
| `backend/universe.py` | `/api/universe` |
| `backend/heatmap.py` | `/api/heatmap/stocks`, `/api/heatmap/world` |
| `backend/screens.py` | `/api/screens` and the agent's technical screen tool |
| `backend/news.py` | `/api/news`, `/api/news/search` |
| `backend/causal.py` | `/api/simulate`, `/api/causal/*`, news ripple effects |
| `backend/ipo.py` | `/api/ipos` |
| `backend/chat.py` | `/api/chat` |
| `backend/voice.py` | `/api/voice/*` |
| `backend/paper.py` | `/api/paper/review` |
| `backend/store.py` | `/api/state/*`, `/api/history/*` |
| `backend/cache.py` | In-memory cache with stale fallback |
| `api/index.py` | Vercel entry point |
| `src/services/api.ts` | Typed client used by the web app |
