# OneLife: Build Spec

> **For Claude Code:** This is the full spec for OneLife, my personal-life CRM. Read all of it before writing code. Then:
> 1. Create a `CLAUDE.md` that covers the stack, conventions, commands, and the rules in "How we work".
> 2. Use plan mode to propose a plan for **Phase 0 only** and wait for my approval.
> 3. Build one phase at a time. Don't start the next phase until the current one meets its acceptance criteria and I've signed off.

---

## 1. What this is

OneLife is a single-user app for tracking my life in three areas: **Health, Finance, and Fun**. It pulls in as much data as it can automatically and makes manual logging fast. It shows progress toward my goals, finds real patterns across areas (for example, how sleep affects spending or how social time affects mood), and sends me a short weekly review with specific suggestions.

It's for me only. It runs on my own infrastructure, and on my iPhone it should feel like a well-kept personal journal, not a corporate dashboard.

## 2. Principles (these decide close calls)

1. **Logging takes under 5 seconds.** If adding something takes more than about two taps and a number, the design is wrong. Prefer automatic capture to manual, and manual to nothing.
2. **Honest insights.** Run the statistics first and write the narrative second. Never report a pattern without the sample size and effect size behind it. Never imply causation. Say "tends to go with", not "causes".
3. **Private by default.** This holds my finances, health, and relationships. Collect the minimum, encrypt what's sensitive, and send the least possible data to third parties (including the LLM).
4. **Calm, not gamified.** No streak-shaming, no badges, no red alert badges. Nudges are gentle and rare.
5. **Every phase ships working.** Each phase is usable alone, not scaffolding for later.

## 3. Platform & stack

These are defaults. Propose changes in plan mode if you have a strong reason.

| Layer | Choice |
|---|---|
| Client | Installable **PWA**, mobile-first (iPhone is the main device), desktop secondary |
| Frontend | React + Vite + TypeScript, hand-written CSS with design tokens (no off-the-shelf component kit that looks generic), D3 or visx for charts, rough.js for sketched chart styling |
| Backend | Python 3.12, **Flask + SQLAlchemy + Alembic** (I know this stack well), JSON API |
| Database | PostgreSQL (SQLite is fine for local dev) |
| Jobs | APScheduler or cron inside the backend container for syncs and nightly analysis |
| Analysis | pandas, numpy, scipy, statsmodels |
| LLM | Anthropic API, latest Sonnet model (`claude-sonnet-5-5`), key from env |
| Infra | Docker Compose; one small personal VPS or Fly.io. **Propose two hosting options with monthly cost.** Deploy with GitHub Actions. |
| Timezone | All "day" logic uses `America/Chicago`. Store timestamps in UTC and bucket by local day. |

**Hard rule:** This is personal infrastructure. Never use or reference my employer's cloud tenant, work accounts, or work calendar.

## 4. Data model

Here are the core entities. Refine field names and types, but keep the structure.

- **goal**: area (health/finance/fun), title, why (free text), metric_id, target_value, direction (increase / decrease / maintain-range), period (daily/weekly/monthly), start_date, end_date (nullable), status
- **metric**: key, display name, unit, area, aggregation (sum / avg / last / count), source(s), is_manual
- **observation**: metric_id, value, observed_at, source, source_ref. Unique on (metric_id, source, source_ref) so every ingest is **idempotent**.
- **event**: things that happen. Type (workout, social, experience, trip, hobby_session, rest, outing), title, start, end, place (text), rating 1–5, notes, optional link to transactions
- **person**: name, relationship, how we met, birthday, desired contact cadence (days), notes. last_contacted_at is derived from interactions.
- **interaction**: person_id, optional event_id, date, kind (in person / call / text / other), note
- **check_in**: date, mood 1–5, energy 1–5, stress 1–5, optional journal text (**encrypted at app level**), tags
- **account**, **balance_snapshot** (daily), **transaction** (Plaid), **category_rule**, **budget** (category + monthly limit), **savings_goal** (name, target amount, target date, linked accounts or manual contributions), **manual_asset** (for net worth items with no feed)
- **integration**: provider, status, last_sync_at, cursor, encrypted credentials/tokens, error log
- **insight**: type, metrics involved, statistic, n, effect size, period, plain-language text, created_at, my feedback (useful / not useful / dismissed)
- **weekly_review**: week, generated text, input stats JSON, feedback

Also build a **daily feature view/table** with one row per local day and every metric aggregated to that day, plus derived columns (weekday, count of social events, total spend, discretionary spend, sleep hours, steps, workouts, mood, energy, free evening yes/no, and so on). The pattern engine reads from this.

## 5. The three areas

### Health (iPhone only, no wearables)

- **Apple Health sync:** Apple Health has no web API. Use the iOS app **Health Auto Export** and its REST automation, which POSTs JSON to `POST /api/ingest/apple-health` with a revocable per-integration bearer token. Build to the app's *actual* payload format (I'll export a sample). Make it idempotent, since the app resends overlapping windows.
  - Metrics: steps, walking/running distance, flights climbed, active energy, sleep analysis (from iPhone Sleep schedule), weight if logged, workouts logged in Health.
  - With no watch, phone step counts undercount on days I don't carry it. Show this caveat in the UI so it doesn't skew insights.
- **Manual quick-logs:** workout (type, minutes, effort 1–5, optional notes), sleep quality 1–5, weight, alcoholic drinks. Keep each to a few taps.
- **Example goals (editable in-app):** workouts per week, average daily steps, average sleep hours, bedtime consistency.

### Finance

- **Plaid** (I've integrated Plaid before): Plaid Link in the PWA, including OAuth redirect handling. Use `/transactions/sync` with stored cursors, plus daily balances. Investments and liabilities are optional for net worth. Start in Sandbox and move to production later.
- **Spending vs budget:** monthly category budgets with a pace indicator ("day 17 of 31, 72% of dining spent"). Use Plaid's personal-finance categories, plus my own rules and manual overrides. Exclude transfers and card payments from spend.
- **Savings goals:** progress, contribution rate, and projected completion date at the current pace.
- **Net worth over time:** trend line from daily balance snapshots plus manual assets/liabilities.
- **Ledger import:** I have an existing local-first budgeting PWA called Ledger. Build an importer for its export (I'll provide a sample file) so my history comes over.

### Fun

Fun covers four things. All of them count.

- **Time with people (personal CRM):** people list, desired contact cadence per person, a gentle "haven't seen in a while" list, birthdays, and an interaction log. Calendar events with attendees should *suggest* interactions for me to confirm. Never auto-create them.
- **Experiences & trips:** log events with a rating and notes, link the cost to transactions, and keep a "want to try" list.
- **Hobbies & projects:** log sessions (hobby, minutes, note). Optional ambient sources: GitHub commits on my personal repos and Spotify recently played.
- **Rest & balance:** free evenings per week (derived from my **personal** calendar via iCloud CalDAV or Google), late nights, and days with no plans. Screen time has no API, so allow an optional weekly manual entry.

## 6. Capture UX (the most important part)

- **Today screen** is home. It has a one-tap daily check-in (mood, energy, and stress as tappable 1–5 marks, not sliders), today's goal progress, and a big quick-add button.
- **Quick-add types:** workout, saw someone, did something fun, hobby session, note. Each one is a single short sheet with smart defaults (now, last-used values).
- **iOS Shortcuts:** expose authenticated endpoints and write `docs/shortcuts.md` with step-by-step setup for Shortcuts I can put on my home screen, Action button, or Siri (for example, "Log workout" or "Saw [person]").
- **Offline:** queue entries in IndexedDB and sync when back online. Logging must never fail because of signal.
- **Notifications:** web push (supported for home-screen PWAs on iOS). Off by default, with an optional evening check-in reminder at a time I choose and a Sunday "your weekly review is ready".
- **Later (Phase 4):** natural-language quick-add. I type "dinner with Alex at Young Joni, $60, great night" and Claude parses it into an event, an interaction, and a suggested transaction match. I confirm before anything is saved.

## 7. Patterns & recommendations

### Pattern engine (nightly, Python)

Reads the daily feature table and produces **insight** rows:
- Goal progress, pace, and projected outcome per period
- Rolling 7- and 28-day averages, and trend direction
- Day-of-week effects
- Lagged correlations (lag 0–2 days) between inputs and outcomes. Examples: sleep → next-day mood/energy, social events → spending, workouts → mood, free evenings → stress, spending → mood.
- Anomalies: spending spikes, sleep drops, a person well past their cadence

**Rigor rules (non-negotiable):**
- At least 21 paired days before reporting any correlation
- Report n, effect size, and a plain-language confidence label (weak / moderate / strong)
- Control false discoveries (Benjamini–Hochberg) and surface only the top findings
- Never word a correlation as causation
- Put the stats functions in their own module with unit tests on known synthetic data

### Weekly review (Sunday evening)

- Send **only the computed stats JSON** to Claude, not raw transactions and not journal text (journal text is opt-in via a setting).
- Output a short letter, about 200 words, in a warm, direct, non-preachy voice:
  - What went well
  - What's slipping, relative to my goals
  - 1–3 *specific* suggestions for next week, each tied to a goal and to a finding
  - One reflection question
- Store each review. I can rate it, and recent feedback goes into the next prompt so reviews improve.
- Keep the prompt template in a versioned file, not inline in code.

### Later: "Ask my life"

A chat page where Claude answers questions using tool calls against **read-only SQL views**. It never sees raw tables or writes data.

## 8. Design direction: warm analog

The feel is a well-kept field notebook or personal journal: tactile, calm, unhurried, and a little handmade. It should be beautiful enough that I *want* to open it.

- **Palette:** paper/cream background, warm near-black ink, and one muted accent per area. Health is sage/olive, Finance is deep ink-blue or ochre, Fun is terracotta/rust. Dark mode is "lamplight": deep warm brown with cream ink. Meet WCAG AA contrast.
- **Type:** an expressive serif for headings and big numbers (Fraunces or Newsreader), a readable serif or humanist sans for body, and tabular figures for all numbers. Use a handwritten accent font (such as Caveat) *only* for margin-note annotations, never for data.
- **Texture:** a subtle paper grain (low-opacity SVG noise), cards that feel like index cards or notebook pages, hairline rules, and margin notes. **Avoid** glassmorphism, neon gradients, purple-blue SaaS gradients, heavy drop shadows, and anything that looks like a default component library.
- **Charts:** thin ink lines with dot markers, or rough.js sketched strokes where it adds charm. Annotate charts in margin-note style ("best week since October"). Show habits as a stamped calendar grid and savings goals as a ruler or filling jar. Charm must never cost legibility, so exact numbers are always available.
- **Motion:** gentle ink-fade and page-turn transitions of 150–250 ms. Respect `prefers-reduced-motion`.
- **Layout:** mobile first, bottom nav within thumb reach (**Today · Health · Money · Fun · Review**), large tap targets, and safe-area insets for iPhone.
- **Process:** before building any real screens, make a `/design` style-tile page showing the palette, type scale, a card, a check-in control, a line chart, the calendar grid, and the light and dark modes. I'll approve it first.

## 9. Screens

Today · Health · Money (budget, savings goals, net worth, transactions) · Fun (People, Experiences, Hobbies, Rest) · Review (weekly letters + insight feed) · Goals (create/edit) · Settings (integrations and their health, notifications, export, danger zone)

## 10. Security & privacy

- Single-user auth: **passkey (WebAuthn)** first, with password + TOTP as a fallback. Secure HTTP-only sessions, CSRF protection, rate limiting, HTTPS only.
- Encrypt integration tokens and journal text at the app level with a key from env, and document key rotation.
- Ingest endpoints use per-integration, revocable bearer tokens.
- Logs never contain financial amounts, merchant names, health values, or journal text.
- No third-party analytics, trackers, or CDNs for user data.
- Full export (JSON + CSV) and a guarded "delete everything".
- Nightly encrypted Postgres backup to off-site storage, with a tested restore script.

## 11. Phases & acceptance criteria

**Phase 0: Foundation**
Repo scaffold, Docker Compose, Postgres plus migrations, auth (passkey), deploy pipeline, backups, and the `/design` style tile.
*Done when:* I can install the PWA on my iPhone, log in with a passkey, and approve the style tile.

**Phase 1: Capture & goals**
Data model, goals CRUD, Today screen, check-in, all quick-adds, offline queue, Shortcuts endpoints and docs, goal progress views, and a **seed script that generates 120 days of realistic fake data** so charts can be designed before real data exists.
*Done when:* I've logged real entries from my phone for a few days, including one through a Shortcut and one offline.

**Phase 2: Health & money feeds**
Apple Health ingest, Plaid (sandbox → production), categorization rules, budgets, savings goals, net worth, Ledger import, and integration health in Settings.
*Done when:* real health and bank data flow daily without duplicates, and the budget pace is correct for the current month.

**Phase 3: Fun & people**
People CRM, calendar sync with suggested interactions, experiences, the want-to-try list, hobbies, rest metrics, and optional GitHub and Spotify.
*Done when:* the "haven't seen in a while" list and the free-evenings metric are accurate for a week of my real calendar.

**Phase 4: Intelligence**
Daily feature table, pattern engine with tests, insight feed, weekly review via Claude, push notifications, and natural-language quick-add.
*Done when:* a weekly review generates from real data, and every claim in it traces back to a stored insight.

**Phase 5: Polish**
"Ask my life" chat, performance, accessibility pass, empty states, and onboarding for adding goals.

## 12. How we work

- Plan mode at the start of every phase, then wait for my approval.
- Ask before adding a dependency that isn't in the stack table.
- Tests: pytest for ingest idempotency, stats functions, and budget math. Playwright smoke tests of capture flows at an iPhone viewport.
- Keep `docs/decisions.md` (short ADR-style entries), `docs/integrations.md` (setup steps for each source), and `docs/shortcuts.md` up to date.
- Small, reviewable commits. Never commit secrets. Use `.env.example` for every variable.
- If something in this spec turns out to be impossible or a bad idea (an API changed, a cost surprise), stop and tell me. Don't quietly work around it.
