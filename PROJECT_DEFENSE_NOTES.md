# VITTIYA: Project Defense Notes and Competitor Analysis

> Study guide for the seminar evaluation, viva and technical defense
> **Project:** VITTIYA, Economic Intelligence Terminal for Indian and global markets
> **Specialization:** B.Tech Computer Science & Engineering (Full Stack Development)
> **Mentor:** Dr. Adeeb Mansoor Ansari
> **Live app:** https://vittiya.vercel.app

---

## Contents
1. What is used (stack, data sources, algorithms)
2. How it works (request pipeline)
3. When things refresh (polling and triggers)
4. What we will do next (roadmap)
5. How it differs from competitors

---

## 1. What is used

### A. Stack
- **Frontend:** React 19 and TypeScript, built with Vite 8, styled with Tailwind CSS 4 and a custom design system (Inter type, dark and light themes). Charts with Recharts and a custom candlestick chart, the causal graph with React Flow, the world map with Leaflet, and a custom squarified treemap for the heatmap.
- **Backend:** Python FastAPI with httpx (async HTTP), run as a Vercel serverless function.
- **Database:** Neon Postgres (free tier) for user data only: watchlist, holdings, SIP plans, tracked IPOs, the paper trading account and activity history, under a private sync code.
- **Hosting:** Vercel free tier for both the web app and the API on one domain; the web app is installable as a desktop app (PWA) on Windows and macOS.

### B. Data sources (all live, all free)
- **Yahoo Finance** chart, spark and search endpoints, called from the backend: quotes, intraday sparklines, OHLCV candles from 1 day to 5 years, stock statistics.
- **NSE and BSE bhavcopies and securities lists:** every listed Indian stock (about 5,300) with the latest session's price, volume and turnover. **NASDAQ Trader directory:** every US-listed stock.
- **NSE Indices constituent lists:** members and sectors of the Nifty 50, Next 50, Midcap 150, Bank and IT indices for the heatmap and screeners.
- **News RSS:** Economic Times, Moneycontrol, Mint, NDTV Profit and topic searches on Google News.
- **IPO Guru API:** IPOs (Mainboard and SME) with GMP and subscription.
- **Groq API (free tier):** GPT-OSS 120B drafts the agent's answers and Qwen 3.8 27B cross-checks them, Whisper for speech to text, Orpheus for a natural voice.

### C. Core algorithms (details in `ALGORITHMS_README.md`)
1. **Causal shock propagation:** a weighted DAG of 51 nodes and 79 edges, traversed in topological order (Kahn's algorithm, O(V + E)) with 0.85 damping per hop; impact, risk and opportunity scores as `100 × tanh(Σ / 3)`; confidence from `0.92^hops`, adjusted by live prices.
2. **News analysis:** deduplication by URL hash and title Jaccard similarity ≥ 0.6, lexicon sentiment from −100 to 100, category, scope and 1st, 2nd and 3rd-order effects from the causal graph.
3. **Technical screens:** RSI(14, Wilder), MACD(12, 26, 9), SMA 50/200, 20-day and 52-week extremes and volume ratio across about 250 stocks.
4. **Squarified treemap** for the sector heatmap, weighted by traded value.
5. **Paper trading review:** FIFO replay of orders, win rate, payoff ratio, profit factor, holding periods, concentration, habits and a 0 to 100 score against the Nifty 50.
6. **Market session engine:** per-venue timezones and hours plus a 45-minute freshness check, so holidays read as closed.
7. **Agent loop:** conversation memory (recent turns word for word, older ones summarised), plan, parallel tool calls, answer with sources, then a second model from another family cross-checks the draft against the evidence; each step goes to a model that still has enough of its per-minute token budget, with a deterministic fallback.
8. **Voice activity detection:** RMS level against a learned noise floor to detect when the user stops speaking, with extra time after the first words, waiting for the rest of a sentence that trails off, and listening while the agent works so a question can be given in parts.

---

## 2. How it works

```
Browser (React app)
   │  /api/... (same domain)
   ▼
FastAPI on Vercel ──▶ in-memory cache (fresh within TTL, stale fallback marked as such)
   │                    │
   │                    └──▶ Yahoo Finance · NSE/BSE files · NSE Indices · RSS feeds · IPO Guru · Groq
   │
   ├──▶ analysis: causal engine, news analysis, screens, heatmap, paper review, agent
   └──▶ Postgres: user data and history only
```

1. The browser calls `/api/...` on the same domain. No browser CORS proxies are involved: the backend talks to every source directly.
2. Each source call goes through a short cache so repeated requests stay within the source's limits; public responses are also cached at Vercel's edge for 15 seconds to 10 minutes depending on how fast the data changes.
3. The backend computes everything derived (sentiment, ripple effects, scores, indicators) and returns typed JSON.
4. If a source fails, the screen says the data is unavailable. No sample or old values are filled in, and stale cached values are labelled.
5. Quotes carry `OPEN` or `CLOSED` from the session engine, and prices are shown in the instrument's own currency.

---

## 3. When things refresh

| What | Trigger | Frequency |
| :--- | :--- | :--- |
| Header ticker and visible quotes | Polling while the tab is visible | every 20 to 60 seconds depending on the screen |
| Stock heatmap | Polling | every 60 seconds (edge cache 45 seconds) |
| Technical screens | Polling | every 5 minutes (scan cached 15 minutes) |
| News wire and News Radar | Polling | every 3 minutes, with an alert for new high-impact headlines |
| Causal simulation | User types a scenario or clicks a headline | on demand |
| Agent and voice | User message or speech | on demand; voice listens again after each reply |
| Paper trading positions | Polling | every 30 seconds |
| User data sync | Any change to watchlist, holdings, IPOs, SIP plans or paper account | pushed to Postgres shortly after the change |

Polling pauses while the browser tab is hidden.

---

## 4. Roadmap

1. **Watchlist alerts and events calendar:** price alerts with browser notifications; results, dividends, splits and bonus dates from exchange announcements.
2. **Stock SIP in paper trading and an ETF explorer.**
3. **Broker integration (read-only first):** import real holdings from broker APIs for stress tests and reviews.
4. **Learned edge weights:** estimate causal edge elasticities from historical price responses instead of fixed values.
5. **Streaming prices:** move from polling to a streaming source where a free one is available.

---

## 5. How it differs from competitors

| Feature | VITTIYA | Bloomberg Terminal | Groww / Zerodha | Moneycontrol Pro | Screener.in |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Cost | Free | about $24,000 a year | Free app | Paid tier | Free with paid tier |
| Causal macro shock analysis | Yes, explainable graph with formulas | Analyst tools, no causal graph | No | No | No |
| 1st, 2nd and 3rd-order news effects | Yes | Partly, through news analytics | No | No | No |
| Sector heatmap and technical screens | Yes | Yes | Yes | Partly | Fundamentals-focused |
| Research agent with live tools, voice and app actions | Yes | Limited | No | No | No |
| Paper trading with behaviour review | Yes | No | No | No | No |
| IPO hub with GMP | Yes | Limited Indian SME coverage | Basic | Articles | No |
| Install | Web app, installable on Windows and macOS | Native software | Mobile and web | Mobile and web | Web |

### Points to highlight in the viva
1. **Causal reasoning, not only correlation.** Screeners show a stock's ratios; VITTIYA shows how a shock such as a Red Sea disruption moves crude, then paint input costs, then paint makers' margins, with the path, lag and reasons visible.
2. **Everything is live and honest.** Every price, headline and IPO figure is fetched live and anything unavailable is shown as unavailable.
3. **An agent that acts and remembers.** The assistant plans, calls live tools in parallel, cites sources, has a second model check every answer, follows the conversation across voice and text ("and TCS?", "compare them") and can operate the app by voice: open screens, place paper orders, edit the watchlist, run scenarios.
4. **Practice with feedback.** Paper trading reviews your behaviour (averaging down, chasing rallies, holding losers) and compares you with the Nifty 50.
5. **Zero cost.** Built and hosted entirely on free tiers.
