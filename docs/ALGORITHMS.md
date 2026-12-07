# VITTIYA Algorithms and Formulas

This document explains the methods behind each part of VITTIYA, with the formulas as they are implemented. File references point to the code.

---

## 1. Causal shock propagation (`backend/causal.py`)

**Graph.** A weighted directed acyclic graph of 51 nodes and 79 edges. Nodes are macro drivers (Red Sea tension, US tariffs, Fed rate, RBI repo, monsoon, government capex, China demand, AI capex), market channels (Brent crude, natural gas, gold, freight, steel, rupee and others, several tied to a live Yahoo symbol) and listed sectors. Each edge `(source, target, elasticity, lag in days, reason)` states how strongly and in which direction a move in the source passes to the target.

**Parsing a scenario.** Free text such as "crude spikes to $110" or "RBI cuts repo by 50 bps" is matched against trigger keywords for each driver.

- Direction: count of rise words against fall words (up, spike, hike, surge versus cut, fall, ease, crash). A tie keeps the driver's default direction.
- Magnitude: a percentage `p` gives `clamp(p / 10, 0.3, 2.0)`; basis points `b` give `clamp(b / 50, 0.4, 2.0)`; words such as war, crash, spike or blockade give 1.5; otherwise 1.0.

**Propagation.** Nodes are visited in topological order (Kahn's algorithm, `O(V + E)`):

```
impact(child) += impact(parent) × elasticity(parent → child) × 0.85
```

The factor 0.85 damps each hop, so distant effects are weaker. Hops and cumulative lag are tracked per node.

**Scores.** From the sector impacts `s_i`:

```
impact      = 100 × tanh( Σ |s_i| / 3 )
risk        = 100 × tanh( Σ max(-s_i, 0) / 3 )
opportunity = 100 × tanh( Σ max(s_i, 0) / 3 )
confidence  = mean_i( 0.92 ^ hops_i ) ± 0.04 for each live price already moving with (or against) the shock
```

`tanh` keeps scores between -100 and 100 and flattens extreme sums. Stock impacts inherit their sector's impact.

**News ripple effects.** For each headline the same parser runs on the text; reached nodes are grouped by hop count into 1st, 2nd and 3rd-order effects with an up or down arrow.

**Portfolio stress test** (`backend/main.py`). Each holding gets a direct leg from its own sector and a market leg through its beta:

```
move % = sector impact × 8 + β × (mean impact across all sectors) × 4
β      = cov(r_stock, r_nifty) / var(r_nifty)   (one year of daily returns)
```

One unit of sector impact is treated as roughly an 8% move; β defaults to 1 when there is not enough history.

---

## 2. News pipeline (`backend/news.py`)

1. **Fetch** about a dozen RSS feeds in parallel (publisher feeds plus topic searches).
2. **Normalise** titles, strip HTML, parse dates.
3. **Deduplicate.** Drop an item when its URL hash was seen, or when its title tokens overlap an earlier title with Jaccard similarity `|A ∩ B| / |A ∪ B| ≥ 0.6`.
4. **Sentiment** with a finance lexicon:

   ```
   raw   = (positive hits − negative hits) / (positive hits + negative hits + 1.5)
   boost = 1 + 0.25 × intensifier words (record, plunge, surge, ...)
   score = clamp(round(raw × 100 × boost), −100, 100)
   ```

   Labels: ≥ 45 bullish, ≥ 15 mildly bullish, ≤ −45 bearish, ≤ −15 mildly bearish, otherwise neutral. The 1.5 in the denominator stops a single word from producing an extreme score.
5. **Category and scope** from keyword rules (Policy, Geopolitics, Supply Chain, IPO and others; Local (India), Global or Glocal).
6. **Severity.** High when `|score| ≥ 50` or the causal engine reaches three or more sectors; medium when `|score| ≥ 20` or any sector is reached.

---

## 3. Market sessions (`backend/market.py`)

Each venue has a timezone and session hours (NSE 09:15 to 15:30 Asia/Kolkata, NYSE 09:30 to 16:00 America/New_York, LSE, Xetra and the other European exchanges, TSE, HKEX, Shanghai, Korea, Taiwan, ASX, Singapore, Jakarta, Bursa Malaysia, NZX, Thailand, Tadawul, Tel Aviv, Johannesburg, Cairo, Istanbul, B3, Mexico and Buenos Aires). Weekends follow each venue: Saturday and Sunday by default, Friday and Saturday for Tadawul and Cairo, Saturday only for Tel Aviv. A symbol is matched to its venue by its exact index code or its exchange suffix. Futures follow CME Globex hours and FX trades from Sunday 17:00 to Friday 17:00 New York time. A quote is `OPEN` only inside the session and when its last trade is less than 45 minutes old, which catches exchange holidays without a holiday table.

---

## 4. Technical screens (`backend/screens.py`)

For each of about 250 stocks (Nifty 50, Next 50, Midcap 150), one year of daily candles is fetched (16 in parallel); the current session's bar is included while the market is open.

| Indicator | Formula |
| :--- | :--- |
| EMA | `EMA_t = x_t × k + EMA_{t−1} × (1 − k)`, `k = 2 / (n + 1)` |
| RSI(14), Wilder | first average gain and loss over 14 days, then `avg = (avg × 13 + today) / 14`; `RSI = 100 − 100 / (1 + avg gain / avg loss)` |
| MACD(12, 26, 9) | `MACD = EMA12 − EMA26`, `signal = EMA9(MACD)` |
| SMA | arithmetic mean of the last 50 or 200 closes |
| Volume ratio | today's volume / mean volume of the previous 20 sessions |

| Screen | Rule |
| :--- | :--- |
| Resistance breakout | close > highest high of the previous 20 sessions |
| Support breakdown | close < lowest low of the previous 20 sessions |
| MACD above / below signal | the MACD − signal sign changed in the last 2 sessions and is now positive / negative |
| RSI oversold / overbought | RSI < 30 / RSI > 70 |
| 52-week high / low | today's high ≥ previous 52-week high / today's low ≤ previous 52-week low |
| Volume shocker | volume ratio ≥ 2.5 |
| Golden / death cross | SMA50 crossed above / below SMA200 in the last 10 sessions |

The latest session is excluded from the reference highs, lows and averages so a stock cannot break out against itself. Results are cached for 15 minutes.

---

## 5. Stock heatmap (`backend/heatmap.py`, `src/lib/treemap.ts`)

- **Sector strength** = traded-value weighted mean move: `Σ (w_i × change_i) / Σ w_i`, with `w_i` the stock's traded value in the latest session.
- **Layout.** A squarified treemap (Bruls, Huizing and van Wijk): sectors are laid out first by total weight, then stocks inside each sector. Items are sorted by area and added to the current row while that improves the worst aspect ratio `max(side² × max / sum², sum² / (side² × min))`; otherwise the row is fixed and a new one starts along the shorter side. Tiles stay close to square, which keeps them readable.
- **Colour.** A diverging scale: neutral grey at 0%, full green or red at ±3%, linearly mixed in between.
- **World heatmap.** The same layout with equal areas for about 37 major indices grouped by region; region strength is the simple mean of its indices' moves, since index turnover is not comparable across currencies.

---

## 6. Paper trading review (`backend/paper.py`, `src/lib/paper.ts`)

**Charges** on each order (equity delivery): STT 0.1% of value on both sides, exchange charge 0.00297%, SEBI fee 0.0001%, GST 18% on exchange and SEBI charges, stamp duty 0.015% on buys.

**Replay.** Orders are replayed in time order with FIFO lots. Each sell closes the oldest lots, which gives realised P&L and the days each lot was held. Habits are counted as orders are replayed: buying below your average cost (averaging down), buying on a day the stock was up 3% or more (chasing), and buying after a fall of 3% or more.

**Metrics.** Win rate, average win and loss, payoff ratio (average win / average loss), profit factor (gross profit / gross loss), holding days for winners and losers, largest position and top sector as a share of equity, cash share, orders per week and the return against the Nifty 50 over the same period.

**Score** (0 to 100, starting at 50):

| Factor | Effect |
| :--- | :--- |
| Return minus Nifty 50 return (after one day) | ±1.5 per percentage point, capped at ±15 |
| Win rate (3 or more closed trades) | `(win rate − 50) / 5` |
| Profit factor | `(PF − 1) × 8`, capped at ±10 |
| Holding losers more than 1.5 times as long as winners | −6 |
| Averaging down | −2 each, up to −8 |
| Chasing up-days | −1.5 each, up to −6 |
| More than 15 orders a week | −6 |
| One stock over 25% of the account | −6 |
| One sector over 40% | −4 |

Grades: 80 and above Excellent, 65 Good, 45 Developing, below that Needs work.

---

## 7. VITTIYA Agent (`backend/chat.py`)

0. **Conversation memory.** The chat screen and the voice assistant share one conversation, kept in the browser, and send its latest 24 messages with each question. Consecutive messages from the same side are joined, so a request typed or spoken in parts arrives as one turn. Recent turns are passed word for word up to a budget (7,000 characters for text, 4,000 for voice, at most 12 turns; older answers lose their source lists); anything older becomes a short digest in the system prompt ("User: …", "You: …", 180 characters each). The system rules tell the model to resolve "it", "them", "and TCS?" or "no, I meant…" from context and to combine continuations into one request. The model receives the question, the system rules and the tool list. In each round it may call several tools; independent calls run in parallel. There are at most 6 rounds.
2. **Tools.** Quotes, stock statistics, stock list screener, technical screens, comparison, news, web reference, causal simulation, IPOs, stress test, allocation plan (with live index examples), calculator, the user's saved portfolio and paper trades, and app tools that return actions for the client to perform.
3. **Check.** If the user asked for an action and the reply claims it was done without an action tool being called, the agent is asked once to actually call it.
4. **Answer** with sources taken only from tool results, and the screen to open.
5. **Second model cross-check.** The draft goes to a model from a different family (by default Qwen 3.8 27B when GPT-OSS 120B drafts; chosen from the models the provider currently serves) with the conversation, the latest question, the tool evidence and the draft. It answers in JSON: `ok`, or `revise` with the issues and a corrected reply, checking context (follow-ups and corrections), completeness, figures against the evidence and safety. A revision is used only if it keeps at least 35% of the draft's length, adds no link that is not in the draft or the evidence, and adds at most 3 figures found in neither; otherwise the draft stands. Whichever model drafted, the reviewer is the first model of another family that still has enough of its per-minute budget for the check; if none has, the check is skipped rather than delaying the answer. It is also skipped when time is short (it has 12 seconds, 6 for voice) or when the reply only performed an app action.
6. **Token budget routing.** On the free tier every model has its own budget of 8,000 tokens a minute, and each request is charged its prompt plus its reply budget up front, so one researched answer (a tool round, an answer round and the check, about 12,000 tokens) is more than one model can take in a minute. After every call the agent reads the model's remaining budget and refill time from the rate-limit headers (or from the limit, usage and wait stated in a refusal) and assumes a linear refill:

   ```
   free(t)  = min(limit, remaining + (limit − remaining) × (t − t_call) / refill_time)
   wait(n)  = (n − free(t)) / ((limit − remaining) / refill_time)     for a request of n tokens
   n        ≈ 1.03 × characters of messages and tools / c + reply budget
   ```

   `c`, the characters per token, is learned for each model from the prompt sizes the provider reports (about 4.2 for gpt-oss and 3.6 for Qwen to start). A model that refuses a request as too large for its input limit is not sent a larger one for 15 minutes.

   Each round goes to the first model, in order of preference, that can take it within 2 seconds; if none can, the agent waits for the one that frees up soonest (up to 20 seconds per request, 6 for voice, and never past the time limit). So the rounds of one answer are often shared, for example GPT-OSS 120B chooses the tools, Qwen 3.8 27B writes the answer and GPT-OSS 120B checks it. To keep requests small, parallel tool results share 6,000 characters per round, older results are shortened when a request would not fit in one model's budget, gpt-oss and Qwen 3.8 run with low reasoning effort, and the project description is added only when the user asks about the project.
7. **Reliability.** On a refusal the agent waits as long as the provider asks (up to 8 seconds) and retries, then tries the other models. If no model is available, a deterministic fallback answers from the same live tools (calculators, IPOs, scenarios, stock ideas, technical screens, stock lookups, news, reference). It first rewrites a short follow-up into a standalone request: the subject of the previous question is found as the longest run of words that are not question or finance filler words, then "and TCS?" after "How is Reliance doing?" becomes "How is TCS doing?" and "any news on it?" becomes "any news on Reliance?".

---

## 8. Voice (`src/lib/voice.ts`, `backend/voice.py`)

- **End of speech detection.** The microphone level is measured as RMS every 50 ms. The first 300 ms learn the room's noise floor; speech is any level above `max(0.018, 2.8 × floor)`. Recording ends after 1.1 s of silence (1.7 s if the user has spoken for less than 1.5 s, since people often pause after the first words), after 8 s with no speech, or at 20 s.
- **Speaking in parts.** If a transcript ends mid-sentence (a trailing comma or ellipsis, or a last word such as "and", "of", "the", "with" or "um"), the assistant waits up to 3.5 s more, twice at most, and joins the parts. While the agent is working the microphone stays open: if the user keeps talking, the new words are transcribed, the pending request is cancelled and the joined question is asked again.
- **Transcription** with Whisper, given a prompt of market terms (NSE, Nifty, GMP, crore) to improve spelling. Segments Whisper itself marks as probably not speech (`no_speech_prob > 0.6` with `avg_logprob < −0.7`) are dropped, which removes the "Thank you." it tends to invent for background noise.
- **Speaking.** The reply is cleaned for speech (₹2,546 becomes "2,546 rupees", % becomes "percent"), split at sentence boundaries into clips of at most 190 characters, and the next clip is fetched while the current one plays. If the natural voice is unavailable, the best installed browser voice is chosen by language match and quality.

---

## 9. Caching (`backend/cache.py`)

Each source call goes through `cached(key, ttl, loader, max_stale)`: a fresh value is returned within `ttl`; after that the loader runs again, and if it fails a value up to `max_stale` old is returned and marked stale so the app can say so. Concurrent requests for the same key share one upstream call.
