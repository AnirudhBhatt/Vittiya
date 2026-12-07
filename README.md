# VITTIYA: Economic Intelligence Terminal

[![CI](https://github.com/AnirudhBhatt/Vittiya/actions/workflows/ci.yml/badge.svg)](https://github.com/AnirudhBhatt/Vittiya/actions/workflows/ci.yml) [![Live app](https://img.shields.io/badge/live-vittiya.vercel.app-00D09C)](https://vittiya.vercel.app) ![React 19](https://img.shields.io/badge/React-19-61DAFB) ![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688)

VITTIYA is a web terminal for Indian and global markets. It combines live prices and charts, a sector heatmap, technical screeners, an analysed news feed, a causal graph that traces how a macro shock moves through sectors and stocks, IPO tracking with grey market premium data, portfolio stress testing, paper trading, and a research agent you can type or talk to that answers from live data and operates the app.

**Live app:** https://vittiya.vercel.app · **Docs:** [API reference](docs/API.md) · [Algorithms and formulas](docs/ALGORITHMS.md)

| | |
| :---: | :---: |
| ![Dashboard](docs/screenshots/dashboard.jpg) | ![Market heatmap](docs/screenshots/heatmap.jpg) |
| **Dashboard:** indices, breadth, the Nifty 50 heatmap and the analysed news wire | **Market heatmap:** every index member by sector, sized by value traded |
| ![Causal DAG](docs/screenshots/causal.jpg) | ![Causal Brain](docs/screenshots/brain.jpg) |
| **Causal DAG:** a scenario propagated through drivers and sectors, with scores | **Causal Brain:** today's headlines run through the causal engine |
| ![Stock detail](docs/screenshots/stock.jpg) | ![Technical screeners](docs/screenshots/screens.jpg) |
| **Stock detail:** candles from 1D to 5Y with SMA and RSI | **Screeners:** eleven technical screens over 250 stocks |

<sub>Screens captured from the live app during NSE trading hours.</sub>

---

## Team

| Name | SAP ID | Program | Role |
| :--- | :--- | :--- | :--- |
| **Anirudh Bhatt** | 500119692 | B.Tech CSE (Full Stack Development) | System architect, causal graph engine |
| **Himanshu Kadyan** | 500124212 | B.Tech CSE (Full Stack Development) | Full stack and market data |
| **Ishita Pradhan** | 500119414 | B.Tech CSE (Full Stack Development) | UI/UX and design system |
| **Pranav Rai** | 500124723 | B.Tech CSE (Full Stack Development) | Data analytics and risk modelling |

**Mentor:** Dr. Adeeb Mansoor Ansari

Developed as the B.Tech CSE (Full Stack Development) major project at the School of Computer Science, UPES, Dehradun.

---

## Features

| Module | What it does |
| :--- | :--- |
| **Dashboard** | Market breadth, index cards with sparklines, a live Nifty 50 heatmap, Nifty 50 movers, commodities, open IPOs and scenarios built from today's headlines. |
| **Explore Stocks** | All Nifty 50 constituents with live quotes, sector performance, an index chart with 1D to 5Y timeframes and a saved watchlist. |
| **All Stocks** | Every stock on NSE and BSE (Mainboard and SME, about 5,300 companies) with the latest session's price, change, volume and turnover from the exchange bhavcopies, and every stock on NASDAQ, NYSE, NYSE American and Cboe (about 5,900). Live quotes for the rows on screen, search, exchange and industry filters, sorting and paging. |
| **Stock detail** | Candlestick or line chart (1D, 1W, 1M, 3M, 6M, 1Y, 5Y) with SMA 20/50, RSI and volume, day and 52-week ranges, returns, volatility, dividends, company news and a SIP planner based on the stock's own 5-year CAGR. Prices show in the instrument's currency (₹, $ and so on). |
| **News Radar** | Headlines from Indian and global finance feeds, deduplicated, scored for sentiment, tagged by category and scope, with 1st, 2nd and 3rd-order effects derived from the causal graph. Refreshes every 3 minutes. |
| **Causal DAG** | Type any scenario ("crude spikes to $110", "RBI cuts repo by 50 bps"). The engine parses the triggers, propagates them through a weighted graph of macro drivers and sectors, anchors the result to live prices, and shows impact, risk, opportunity and confidence with the formulas behind them. |
| **Causal Brain** | Runs the engine on today's most market-moving headlines and lists the sectors and stocks that benefit or are exposed, with short-term or structural horizons. |
| **IPOs** | The full history of Mainboard and SME issues (1,200+), open, upcoming, closed and listed, with price band, GMP, subscription and listing gains, each shown with the time it was fetched. Search across all of them and track the issues you applied for. Live IPO headlines sit alongside. |
| **Commodities** | Energy, metals and agricultural futures with session ranges and the Indian sectors each one affects. |
| **FX & Currency** | Live rupee cross rates, a conversion cost calculator (markup, GST slabs, fixed fees) and history charts. |
| **Market Heatmap** | Sector treemap of the Nifty 50, Nifty Next 50, Nifty Midcap 150, Nifty Bank and Nifty IT members: tiles sized by value traded (or equal), coloured by today's live move, with hover cards (price, intraday sparkline, value traded), breadth, median move, strongest and weakest sector, a sector strength chart and top movers. A World markets view shows country benchmarks grouped by region, a map with trade lanes that matter to India, country headlines, and below them a world heatmap in the same treemap style: about 37 major indices across the Americas, Europe, Asia Pacific and the Middle East and Africa, each with its live move, session status, region strength and the biggest movers. |
| **Screeners** | Eleven technical screens over about 250 stocks (Nifty 50, Next 50 and Midcap 150) computed from live daily candles: resistance breakouts and support breakdowns (20-day), MACD crosses, RSI oversold and overbought, 52-week highs and lows, volume shockers (2.5x the 20-day average) and golden and death crosses. Results show RSI, volume ratio, 52-week range position, a 60-day chart and the other screens each stock triggers. |
| **Supply Chain** | Input sensitivities, suppliers, customers and revenue mix for major Indian companies, with live prices for each input. |
| **Portfolio Stress Test** | Enter holdings, choose or type a shock, and get an estimated move per stock from its sector link and 1-year beta to the Nifty 50. |
| **Paper Trading** | Practise with ₹10,00,000 of virtual money: buy and sell NSE/BSE stocks at live prices with realistic delivery charges, track positions, P&L and order history, and get a performance review (return vs Nifty 50, win rate, payoff ratio, holding periods, concentration and habits such as averaging down or chasing up-days) with a practice score. |
| **My History** | Your own activity saved to the database: scenarios run, stress tests, questions asked, tracked IPOs, watchlist, holdings and SIP plans, with a private sync code to restore them on another device. |
| **Calculators** | SIP, FD, lumpsum, SWP, mutual fund CAGR, SSY, income tax (old vs new), PPF, EPF, RD, EMI, GST and XIRR. |
| **Assistant** | The VITTIYA Agent: plans, calls live tools in parallel (quotes, stock stats, stock list screener, technical screens, comparison, news, web reference, causal simulation, IPOs, stress test, allocation, your saved data and paper trades, calculations) and answers with sources and a link to the right screen. Several models work together: GPT-OSS 120B leads, Qwen 3.8 27B and GPT-OSS 20B take over steps when it reaches its per-minute limit, and a model from a different family than the one that wrote the answer checks it against the live evidence and the conversation before you see it. It remembers the conversation, so follow-ups such as "and TCS?", "compare them" or "no, I meant HDFC Bank" work, and a request split over several messages is answered as one. Questions can be dictated and replies read aloud. |
| **Voice assistant (VITTIYA Live)** | Full-screen, hands-free voice mode (button on every screen or `Alt + V`). Speak naturally, even in parts: it waits when a sentence trails off ("compare Infosys and…"), keeps listening while it works so anything you add joins the question, and shares one conversation with the chat screen, so you can ask by voice and follow up by typing or the other way round. It transcribes with Whisper and the VITTIYA Agent answers in a natural neural voice while acting on the app: opening screens and stocks, placing paper orders, editing the watchlist, running scenarios or switching theme. Interrupt by tapping the orb, say "bye" to end. Falls back to the browser's own speech engine when the free speech quota is used up. English and Hindi. |

Also included: a consistent design system (Inter type, layered cards, page heroes, stat cards) in dark and light themes; installable desktop app on Windows and macOS (Chrome, Edge and Safari "Add to Dock") with its own window, icon and shortcuts; a live ticker strip with NSE and US session status, `Ctrl/Cmd + K` search across NSE, BSE and US listings, high-impact news alerts, dark and light themes, and a responsive layout for phones. Watchlist, holdings, SIP plans, tracked IPOs and the paper trading account are saved to the database under a private sync code, along with an activity history. Quotes, charts and headlines are never stored: they are fetched live, and anything a source cannot provide is shown as unavailable rather than filled with old or sample values. The one shared copy is the latest IPO feed, refreshed every three hours so the free IPO API's daily quota covers every visitor, and always shown with the time it was fetched.

---

## Architecture

```
React + Vite frontend  ──/api──▶  FastAPI backend  ──▶  Yahoo Finance (quotes, charts, search)
                                        │             ──▶  RSS news feeds (Economic Times, Moneycontrol, Mint, NDTV Profit, Google News)
                                        │             ──▶  NSE/BSE lists and bhavcopies, NASDAQ Trader directory (all listed stocks)
                                        │             ──▶  NSE Indices constituent lists (heatmap and screeners)
                                        │             ──▶  Wikipedia (reference links for the assistant)
                                        │             ──▶  IPO Guru API (IPO and GMP data, optional key)
                                        │             ──▶  Groq or any OpenAI-compatible model API (optional key; also Whisper and Orpheus for voice)
                                        ├── Postgres (Neon free tier) for user data, activity history and the shared IPO feed snapshot
                                        └── short in-memory and CDN caching, per-IP rate limits
```

**Backend modules (`backend/`)**

| File | Responsibility |
| :--- | :--- |
| `main.py` | API routes, CORS, gzip, rate limiting |
| `market.py` | Batched quotes, OHLCV candles per timeframe, stock statistics, symbol search, exchange session logic |
| `symbols.py` | Index, commodity, FX and Nifty 50 symbol maps (for example `MIDCPNIFTY → NIFTY_MID_SELECT.NS`, `BRENT → BZ=F`) |
| `news.py` | Feed ingestion, deduplication (URL and title similarity), sentiment lexicon, categorisation, ripple effects |
| `causal.py` | Weighted causal DAG, trigger parsing, topological propagation, scoring |
| `voice.py` | Speech to text and natural voice through the Groq API |
| `paper.py` | Paper trading review: FIFO replay, live valuation, benchmark and habit analysis |
| `heatmap.py` | Index constituents by sector with live moves for the stock heatmap, and the world index heatmap |
| `screens.py` | Technical indicators (RSI, MACD, moving averages, 20-day and 52-week extremes, volume ratio) and the eleven screens |
| `universe.py` | Every NSE, BSE and US-listed stock (NSE securities lists, NSE and BSE bhavcopies, NASDAQ Trader symbol directory) |
| `ipo.py` | IPO and GMP feed: one shared snapshot refreshed every three hours, quota-aware handling of the provider's limits |
| `store.py` | User data and activity history in Postgres (SQLite locally) |
| `chat.py` | VITTIYA Agent: conversation memory, plan, parallel tool calls, app actions, a second model that cross-checks each draft, routing each step to a model with enough of its per-minute token budget, and a deterministic fallback from live data when no model is available |
| `cache.py` | Short-lived request cache that keeps sources within their rate limits |

### Causal engine in brief

1. Triggers are parsed from text (for example "crude", "repo rate", "monsoon") with a direction and magnitude.
2. Shocks propagate through the graph in topological order. Each edge has an elasticity, a lag in days and a reason; every hop is damped by 0.85.
3. Sector scores use `100 × tanh(x / 3)`. Confidence starts at `0.92^hops` and moves by ±0.04 when live prices confirm or contradict the expected direction.

### API

| Method | Path | Description |
| :--- | :--- | :--- |
| GET | `/api/health` | Status and configured integrations |
| GET | `/api/ticker-strip` | Header ticker with session status |
| GET | `/api/quotes?symbols=` | Batched quotes |
| GET | `/api/stock/{symbol}` | Stock detail and statistics |
| GET | `/api/candles/{symbol}?tf=1D` | OHLCV candles for `1D, 1W, 1M, 3M, 6M, 1Y, 5Y` |
| GET | `/api/search?q=` | Symbol search |
| GET | `/api/markets/overview` | Indices, Nifty 50, movers, sectors, breadth |
| GET | `/api/commodities`, `/api/fx`, `/api/heatmap` | Commodity, currency and country index quotes |
| GET | `/api/heatmap/stocks?index=nifty50\|next50\|midcap150\|bank\|it` | Index members by sector with live moves, breadth and sector strength |
| GET | `/api/heatmap/world` | Major world indices by region with live moves, session status, breadth and region strength |
| GET | `/api/screens` | Technical screens with counts and per-stock indicators |
| GET | `/api/news`, `/api/news/search?q=` | Analysed news feed and search |
| GET | `/api/universe?market=india\|us&q=&exchange=&industry=&sort=&page=` | All listed stocks in India or the US |
| GET | `/api/ipos` | IPO list (full history) |
| POST | `/api/simulate` | Causal simulation for a text scenario |
| GET | `/api/causal/graph`, `/api/causal/live` | Graph definition and headline scenarios |
| POST | `/api/portfolio/stress` | Portfolio stress test |
| POST | `/api/chat` | Assistant |
| POST | `/api/voice/transcribe`, `/api/voice/speak` | Speech to text (Whisper) and natural text to speech (Orpheus) |
| POST | `/api/paper/review` | Paper trading performance and behaviour report |
| GET, PUT | `/api/state/{code}` | Saved watchlist, holdings, tracked IPOs and SIP plans |
| GET, POST, DELETE | `/api/history/{code}` | Activity history |

---

## Run locally

Requirements: Node.js 20+ and Python 3.11+.

```bash
# 1. Backend
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

```bash
# 2. Frontend (new terminal, project root)
npm install
npm run dev
```

Open http://localhost:5173. Vite forwards `/api` to the backend on port 8000.

Optional keys go in the backend environment (see `.env.example`):

| Variable | Purpose |
| :--- | :--- |
| `GROQ_API_KEY` | Enables the language model for the assistant (free key at console.groq.com). Without it, the assistant still answers from live tools. |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Use any other OpenAI-compatible provider or model. |
| `LLM_REVIEW_MODEL`, `LLM_REVIEW` | Optional: pick the model that cross-checks answers (by default a different family from the drafting model, chosen from those the provider serves), or set `LLM_REVIEW=off` to skip the check. |
| `IPOGURU_API_KEY` | Live IPO and GMP data (free key, 10 calls a day; the shared snapshot keeps use to about 8). Without it, the IPO screen says the feed is not connected. |
| `DATABASE_URL` | Postgres connection string (set automatically when Neon is added in Vercel). Without it, a local SQLite file is used. |
| `ALLOWED_ORIGINS` | Allowed browser origins when the API is hosted on a different domain. |
| `VITE_API_BASE_URL` | Frontend setting for a separately hosted API. Leave empty when both are on one domain. |

Checks (the same ones run by GitHub Actions on every push and pull request):

```bash
npm run lint                                   # oxlint
npm run build                                  # TypeScript type check and production build
cd backend && pip install -r requirements-dev.txt && python -m pytest -q   # backend unit tests
```

The backend tests cover the causal graph (acyclicity, trigger parsing, damping and score bounds), the technical indicators and screens, news sentiment and de-duplication, the calculators, and the handling of provider rate limits. See [CONTRIBUTING.md](CONTRIBUTING.md) for conventions.

Keys are read only from the environment. Copy `.env.example` to `.env` for local work; `.env` files, databases and virtual environments are excluded by `.gitignore` and must never be committed.

---

## Deployment

The project deploys to Vercel's free tier as one project: the Vite build is served as static files and `api/index.py` runs the FastAPI app as a Python function (see `vercel.json`). Import the GitHub repository in Vercel, add Neon Postgres from the Storage tab (free plan, sets `DATABASE_URL`), add the keys above under Environment Variables, and deploy.

`render.yaml` is included for hosting the API on Render's free tier instead. In that case set `VITE_API_BASE_URL` on the frontend and `ALLOWED_ORIGINS` on the API.

---

## Folder structure

```
├── api/index.py              Vercel function entry point
├── backend/                  FastAPI service (see table above)
├── src/
│   ├── App.tsx               Shell, navigation, news wire
│   ├── components/
│   │   ├── common/           Header ticker, search, chart, logo
│   │   ├── ui/               Shared UI primitives
│   │   └── modules/          One folder per feature
│   ├── hooks/                useApi (polling), usePersistentState, useLightTheme
│   ├── lib/                  Formatting, timeframes, treemap layout, voice, paper trading, sync
│   └── services/api.ts       Typed API client
├── public/                   PWA manifest, service worker, icons
├── docs/
│   ├── API.md                Full API reference
│   ├── ALGORITHMS.md         Algorithms and formulas
│   └── screenshots/          Screens of the live app
├── backend/tests/            Backend unit tests (pytest)
├── .github/                  CI workflow, issue and pull request templates
├── vercel.json, render.yaml  Deployment configs
└── .env.example
```

---

## Data and disclaimer

Market data comes from public Yahoo Finance endpoints and may be delayed. Index constituents come from NSE Indices and session data from NSE and BSE bhavcopies. IPO data is provided by IPO Guru. News belongs to the respective publishers and links to the original articles. VITTIYA is an educational project; nothing in it is investment advice.

---

## License

Copyright © 2026 Anirudh Bhatt. All rights reserved. See [LICENSE](LICENSE). Security reports: [SECURITY.md](SECURITY.md).
