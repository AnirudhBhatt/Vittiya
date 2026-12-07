# VITTIYA: Team Presentation Script and Speech Guide

> Seminar and evaluation presentation script
> **Project:** VITTIYA, Economic Intelligence Terminal for Indian and global markets
> **Specialization:** B.Tech Computer Science & Engineering (Full Stack Development)
> **Mentor:** Dr. Adeeb Mansoor Ansari
> **Live demo:** https://vittiya.vercel.app

---

## Speaker division

| Speaker | SAP ID | Role | Slides |
| :--- | :--- | :--- | :--- |
| **Speaker 1: Anirudh Bhatt** | 500119692 | System architect, causal graph engine, team lead | 1, 2, 3, 4, 12 (title, abstract, problem, conclusion and future work) |
| **Speaker 2: Himanshu Kadyan** | 500124212 | Full stack and market data | 5, 6, 7, 15 (objectives, methodology, tech stack, flowchart) |
| **Speaker 3: Ishita Pradhan** | 500119414 | UI/UX and design system | 8, 9, 16 (screens and live demo, PERT chart and schedule) |
| **Speaker 4: Pranav Rai** | 500124723 | Data analytics and risk modelling | 10, 11, 13 (testing, performance and analytics, references and Q&A) |

---

## Speaker 1: Anirudh Bhatt (slides 1, 2, 3, 4 and 12)

### Slides 1 and 2: Title and team
> "Good morning respected mentor Dr. Adeeb Mansoor Ansari sir and members of the evaluation committee. I am Anirudh Bhatt, presenting with my teammates Himanshu Kadyan, Ishita Pradhan and Pranav Rai from B.Tech Computer Science and Engineering, Full Stack Development. Our major project is **VITTIYA, an Economic Intelligence Terminal** for Indian and global markets, and it is live at vittiya.vercel.app."

### Slide 3: Abstract
> "VITTIYA brings together live market data, analysed news, a causal engine that explains how a macro shock moves through sectors and stocks, a research agent you can type or talk to, and tools to practise and review your own investing, all free.
>
> It covers every NSE and BSE stock, global indices, commodities and currencies; a live sector heatmap and technical screeners; a news radar with sentiment and 1st, 2nd and 3rd-order effects; IPOs with grey market premium; portfolio stress tests; and paper trading with a performance review.
>
> It is built for retail investors, students of finance, IPO applicants and analysts who want to understand why markets move, not just what moved."

**Highlights:** live data only, explainable causal scores, agent with voice, zero cost.

### Slide 4: Problem statement
> "Retail investors face three problems.
>
> First, **scattered information**: prices, news, IPO data and analysis live on different sites, and free tools often show delayed or incomplete data.
>
> Second, **no explanation of cause and effect**: when crude oil spikes or the RBI changes rates, existing tools show the price move but not which sectors and companies it reaches next, or why.
>
> Third, **no safe way to practise with feedback**: beginners learn with real money and rarely see their own habits, such as averaging down or chasing rallies.
>
> VITTIYA addresses all three in one free terminal."

### Slide 12: Conclusion and future work
> "To conclude, VITTIYA unifies live market data, explainable causal analysis, analysed news, a research agent with voice, and practice trading with feedback in a single free web app that installs on Windows and macOS.
>
> Next we plan watchlist price alerts and an events calendar, stock SIPs in paper trading, read-only broker integration, and learning the causal graph's edge weights from historical data.
>
> Thank you. We are happy to take questions."

---

## Speaker 2: Himanshu Kadyan (slides 5, 6, 7 and 15)

### Slide 5: Objectives
> "Our objectives were:
> 1. Live, correct market data for Indian and global indices, every NSE and BSE stock, commodities and currencies, shown in each instrument's own currency and session status.
> 2. A causal engine that propagates a shock through a graph of macro drivers and sectors and explains its scores.
> 3. A news pipeline that removes duplicates, scores sentiment and traces ripple effects.
> 4. A research agent that uses live tools, cites sources and can operate the app, including by voice.
> 5. Practice trading with an honest performance review.
> 6. Everything deployed on free tiers."

### Slides 6 and 15: Methodology and architecture
> "As the flowchart shows, the React app calls our FastAPI backend on the same domain. The backend fetches data directly from the sources: Yahoo Finance for prices and candles, NSE and BSE files for the full stock list, NSE Indices for index members, publisher RSS feeds for news, IPO Guru for IPOs and Groq for the language model and voice.
>
> Every source call passes through a short cache so we stay within each source's limits, and if a source fails the app says so rather than showing old or sample data.
>
> On top of the data, the backend runs our analysis: the causal engine, which traverses the graph in topological order with damping per hop; the news analysis; the technical screens; the heatmap; and the paper trading review. User data such as the watchlist and paper account is stored in Postgres under a private sync code."

**Highlights:** server-side data access (no browser proxies), caching with labelled stale values, O(V + E) graph traversal.

### Slide 7: Tools and technologies
> "Frontend: React 19 with TypeScript, Vite 8 and Tailwind CSS 4. Backend: Python FastAPI with async HTTP. Database: Neon Postgres. Hosting: Vercel, free tier, with the backend as a serverless function. AI: two open-weight language models working together, GPT-OSS 120B to research and draft and Qwen 3.8 27B to cross-check, plus Whisper speech recognition and a neural voice, all through Groq's free tier."

---

## Speaker 3: Ishita Pradhan (slides 8, 9 and 16)

### Slide 8: Screens and live demo
> "Let me show the application.
> - **Dashboard:** market breadth, index cards, a live Nifty 50 heatmap, movers, commodities, IPOs and scenarios from today's headlines.
> - **Heatmap:** every index stock as a tile grouped by sector, sized by money traded and coloured by today's move, with hover details, sector strength and top movers.
> - **Screeners:** breakouts, RSI, MACD, 52-week highs and lows and volume shockers across 250 stocks.
> - **Causal DAG:** type 'crude spikes to 110 dollars' and watch the shock flow to paints, aviation and oil marketing companies, with formulas.
> - **VITTIYA Live:** press Alt + V and ask by voice; it answers and acts, for example placing a paper trade. Then follow up with 'and TCS?' or 'compare them': voice and chat share one conversation, and you can say a question in parts."

**Demo tip:** open the heatmap and the causal DAG first; they are the most visual.

### Slides 9 and 16: PERT chart and critical path
> "We planned the work with three-point estimates, T_e = (a + 4m + b) / 6, across eight tasks. The critical path is:
> - Task A, requirements and scope: 2 weeks
> - Tasks B and C, data integration and core services: 3.5 weeks
> - Tasks E and G, causal engine and alerts: 4.5 weeks
> - Task H, integration, testing and deployment: 2 weeks
>
> This gives a critical path of about 10.91 weeks, roughly 11 weeks. Tasks D and F run in parallel with slack, so they do not delay delivery."

---

## Speaker 4: Pranav Rai (slides 10, 11 and 13)

### Slide 10: Testing
> "Before every release we run static checks and a production build: TypeScript type checking, linting and the Vite build must pass with no errors. We then check every API endpoint against live sources and walk through each screen on desktop and mobile, in dark and light themes, with the browser console open to confirm there are no runtime errors. The agent is tested with real questions, such as 'which stocks are oversold right now', and its answers are compared with the screeners and the source data."

### Slide 11: Performance and analytics
> "Performance comes from batching and caching: quotes are fetched 20 symbols per request, the 250-stock technical scan finishes in about three seconds and is cached for fifteen minutes, and public responses are cached at Vercel's edge.
>
> On analytics: the causal scores use 100 × tanh of the summed sector impacts divided by three; confidence is 0.92 to the power of the number of hops, adjusted when live prices confirm or contradict the shock; the screens use standard RSI, MACD and moving averages; and the paper trading review scores behaviour against the Nifty 50."

---

## Expected questions and answers

### Q1. How do you get live data without browser CORS problems?
**Himanshu:** "The browser never calls the data sources directly. It calls our FastAPI backend on the same domain, and the backend fetches from Yahoo Finance, the exchanges, the news feeds and the IPO API server to server. A short cache keeps us within each source's limits."

### Q2. How is the causal risk score calculated?
**Anirudh / Pranav:** "We model the economy as a directed acyclic graph of drivers, channels and sectors. A scenario sets shocks on driver nodes, and we propagate them in topological order: each edge multiplies by its elasticity and a damping factor of 0.85. Then risk is 100 × tanh of the summed negative sector impacts divided by three, opportunity uses the positive impacts, and confidence is the mean of 0.92 to the power of hops, nudged by live prices."

### Q3. How does the agent avoid making things up?
**Anirudh:** "It answers only from tool results. It calls live tools for quotes, news, screens and simulations, and cites only the sources those tools return. Then a second model from a different family, Qwen, checks the draft from GPT-OSS against the tool evidence and the conversation, and can correct it; we only accept a correction that adds no new links and no unsupported figures. If no model is available, a deterministic fallback answers from the same live tools, and if the agent claims an action without calling the tool, it is made to call it."

### Q4. What does the paper trading review measure?
**Pranav:** "It replays your orders first in, first out, then measures win rate, payoff ratio, profit factor, holding periods, concentration and habits such as averaging down or buying after a 3% rise, and compares your return with the Nifty 50 over the same period. These combine into a score from 0 to 100."

### Q5. Why does your PERT chart give about 11 weeks?
**Ishita:** "Using T_e = (a + 4m + b) / 6, the expected durations on the critical path A, B, C, E and H add up to 2.0 + 2.17 + 1.5 + 3.17 + 2.07 = 10.91 weeks."
