# Decisions

Short ADR-style entries. Newest at the bottom. Each one records a change from `OneLife-SPEC.md` or a choice the spec left open.

## 001 · Everything is free (2026-12-17)
**Decision:** No paid services. Hosting, CI, storage and integrations must have a $0 path.
**Why:** Personal app; the owner wants zero running cost.
**Consequence:** Paid options (Plaid production, Anthropic API, Health Auto Export premium) are flagged with a free alternative before the phase that needs them.

## 002 · Local-first: data lives only on the iPhone (2026-12-17)
**Decision:** Replace the Flask/Postgres server with an on-device IndexedDB database (Dexie). No server stores user data.
**Why:** Free, private by construction, works offline.
**Consequence:** Spec §3 backend (Flask, SQLAlchemy, Alembic, Postgres, APScheduler) and §10 server auth/backups are replaced: schema versions live in `app/src/db/schema.ts`; the backup is a user-held JSON export (`app/src/db/backup.ts`). Phase 4 stats will be TypeScript. Export is the only backup, so the app reminds gently every 30 days.

## 003 · Hosted on GitHub Pages (2026-12-17)
**Decision:** Static build deployed by GitHub Actions to GitHub Pages. Hash routing.
**Why:** Free. Requires a public repo on the free plan.
**Consequences:**
- A personal-data guard (`scripts/check-no-personal-data.mjs`) runs before every deploy; `.gitignore` blocks export and bank files.
- All Pages sites on one account share an origin, so a dedicated GitHub account for OneLife is recommended (own origin).
- The origin must never change: data and the passkey are tied to it.

## 004 · Face ID lock instead of server login (2026-12-17)
**Decision:** A passkey created and verified entirely on the device (`app/src/lib/lock.ts`), as a privacy screen. Replaces spec §10 passkey + password/TOTP login.
**Why:** No server to log in to. Device encryption protects data at rest.
**Consequence:** Lost passkey → "remove lock" with typed confirmation; data is kept.

## 005 · Light-touch fun, "fun, never guilt" (2026-12-17)
**Decision:** Replace principle 4 ("calm, not gamified") with "fun, never guilt": an original 8-bit avatar and rare milestone moments. No XP, streaks, badges or loss penalties.

## 006 · Design direction: calm pixel zine (2026-12-17)
**Decision:** Replace spec §8 "warm analog" with a calm paper/ink base plus 8-bit, anime and punk accents. Fraunces / Newsreader / Silkscreen (pixel font for labels only). One punk accent color, used sparingly. Handwritten font dropped; margin notes are italic serif.

## 007 · Integrations via a stateless free proxy (planned, Phase 2)
**Decision (tentative):** Bank (Teller free dev tier) and Fitbit Air (Google Health API) through a Cloudflare Worker that stores nothing; tokens stay encrypted on the phone (`app/src/lib/secrets.ts`). Final call before Phase 2. (Banks: superseded by 015, Plaid.)

## 008 · Tokens never leave the device
**Decision:** Integration tokens are encrypted with a non-extractable WebCrypto AES-GCM key kept in IndexedDB, and excluded from exports. Moving phones means reconnecting integrations once.
**Key rotation:** Not needed for a non-extractable per-device key; to rotate, delete `secrets.key` from `meta` and reconnect integrations.

## 009 · Tooling
`oxlint` (ships with the Vite template) instead of ESLint. Playwright runs Chromium at an iPhone 15 viewport so the virtual passkey authenticator works; real Safari is checked by hand on the phone.

## 010 · Journal text is stored as plain text on the device (2026-12-17) · superseded by 014
**Decision:** Check-in journal text lives unencrypted in IndexedDB and is included in exports. Replaces spec §4's app-level encryption.
**Why:** The spec's encryption assumed a server. On the phone, iOS device encryption and the Face ID lock cover it. A per-device key would make journals impossible to restore on a new phone.

## 011 · No offline queue (2026-12-17)
**Decision:** Every entry saves straight to on-device storage, so there's nothing to queue. An e2e test logs with the network off.

## 012 · Weeks start Monday; Shortcuts use the clipboard handoff (2026-12-17)
**Decision:** Goal weeks start Monday (Settings can switch to Sunday). Tested on the phone: Shortcut "Open URLs" links open in **Safari**, whose storage is separate from the Home Screen app. So Shortcuts copy a `log/...` entry to the clipboard and the app's **Save from Shortcut** button (on by default) saves it, once per `ref`. If a log link does open in iOS Safari, the app refuses to save there and offers "Copy for OneLife" instead. Hands-free logging waits for the Phase 2 Worker inbox decision. See `docs/shortcuts.md`.

## 013 · Sample data lives in a separate database (2026-12-17)
**Decision:** Sample-data mode switches to the `onelife-demo` IndexedDB database (flag in localStorage), seeded by `app/src/dev/seed.ts`. Real data is never mixed with sample data.

## 014 · No check-in; three tabs; goals per area; saved-money entries (2026-12-17)
**Decision:** The owner doesn't want a daily check-in, so mood, energy, stress and the journal are gone. Dexie `version(3)` deletes the `checkIn` store and backup format 3 drops it from older files (they still import). The bottom nav is **Health · Money · Fun**: Today and Review are removed, and `#/` opens the last tab used. Each area page starts with its goals and an "Add a goal" link scoped to that area. So Money goals work before bank sync, there's a **Saved money** quick-add (`saving` events with an `amount`, metric `money_saved`, link `log/saved?amount=`). The Note quick-add is retired; old notes stay editable. Milestone moments play from any page.
**Why:** The owner asked for less: track three areas and set goals in each. Review (Phase 4 insights) will need a new home when that phase comes.

## 015 · Banks via Plaid's free Trial and a stateless proxy; read-only (2026-12-17)
**Decision:** SoFi and Discover connect through **Plaid's Trial plan** (free, 10 connections for the life of the team, approved for the owner's personal team). Teller, the original choice, withdrew its API in 2026.
- A Cloudflare Worker (`worker/`) holds Plaid's `client_id` and secret and allows only five calls: Link token, exchange, `/accounts/get`, `/transactions/sync` and `/item/remove`.
- The products are fixed to `transactions` in the Worker, so no money-movement product can be requested.
- A random app key (set as a Worker secret, entered once on the phone and stored encrypted) keeps strangers from using the proxy and spending the 10 connections. CORS is limited to the site.
- The Worker has no storage bindings, and logging is off.
- Access tokens are stored encrypted on the phone (`lib/secrets.ts`) and are never exported.
- Accounts and transactions live only on the phone and are included in backups (format 4).
- Plaid Link's script loads from Plaid's CDN only when connecting. It is Plaid's sign-in window, not storage for user data.

**Why:** It is the only free, maintained aggregator that covers large US banks. The owner requires read-only access. That is enforced by the products requested and by the Worker allowlist. For banks without OAuth, Plaid signs in the way the bank's app does, so the bank itself doesn't enforce read-only. File import remains the no-third-party fallback.

## 016 · Pause real-bank sync and encrypt backups

The stateless Worker supports Plaid Sandbox only. Plaid’s production guidance requires keeping long-lived access tokens out of the browser. Version 5 of the local database removes existing Plaid tokens and proxy settings and marks the old accounts disconnected. Historical account and transaction rows stay available. Account authorizations can be revoked through Plaid or the institution.

New backup files use AES-256-GCM and derive the key from a user passphrase with PBKDF2-HMAC-SHA256, a random salt, and 600,000 iterations. The backup payload keeps its existing format for migration. Older JSON backups can still be restored. Device credentials and proxy settings cannot be restored from a file. Plain CSV export has been removed.


## 017 · Owner-authenticated Plaid sync on free plans

The owner approved storing encrypted Plaid credentials in Cloudflare for real-bank sync, conditional on its remaining free. The dedicated production Worker uses a SQLite-backed Durable Object. Its storage holds only an opaque connection ID and an AES-256-GCM protected access token. An independent Worker secret encrypts the token. The owner key issues a signed session that expires after 30 minutes. OneLife keeps the session only in the current browser tab and downloads read-only account and transaction fields into IndexedDB.

The regular Worker deployment remains Sandbox-only. The production Worker requires an explicit Trial confirmation secret, and the regular app build has no production Worker URL unless set at build time. Use Workers Free and Plaid Trial. Leave sync disabled if either condition is unavailable. This replaces the stateless proxy rule for production banking credentials only.

## 018 · Money by calendar month

Money shows posted spending after refunds and estimated bank savings from income minus spending. Known transfers and credit-card payments are excluded from both totals. Manually logged savings stay separate. Dollar spending and estimated savings goals use USD transactions. Totals display each currency separately.

Current net worth uses the latest tracked assets less card and loan balances. Bank refreshes keep one local balance snapshot per account per day. Earlier months use the latest recorded balance for each account during that month. Older transaction history does not imply a historical balance. Balance snapshots are included in encrypted backups, and deleting an account's downloaded data also removes its snapshots.

## 019 · Current net worth and monthly reporting

Money shows income, spend, and savings at the top of each month. Accounts shows current balances and net worth. Refreshes update the current balances without adding new historical snapshots. Previously recorded snapshots remain in local storage and encrypted backups.

Monthly spend, estimated savings, trends, and bank goals use the same transaction reporting rules. Posted paychecks in the final seven calendar days normally belong to the following month. OneLife can identify likely payroll when deposits from the same payer in the same account repeat at comparable amounts near midmonth and month-end. The bank posting date stays on the transaction. OneLife excludes recognized card payments and pairs equal and opposite entries across accounts when the dates and bank memos support a match. Unclassified posted checking and savings deposits and withdrawals count provisionally as income and spending. Unclassified posted card credits reduce spending. Reporting corrections and optional paycheck payer rules for matching deposits in the same account are kept locally across syncs and encrypted backups.

Trends use the locally synced history and show its date range. When an active bank or card account's first posted transaction is after the start of a month, that currency's totals are marked partial. Money shows the recorded income and spending and withholds savings for that currency. New production connections request up to 730 days within Plaid Transactions. Existing connections keep the lookback they were initialized with, and each institution can return less than requested.

## 020 · Import older bank transactions

SoFi checking and savings exports and Capital One and Citi credit card exports add posted transactions to the corresponding linked account through Settings → Banks → Import bank CSV. The app previews what it will add and leaves dates from the first Plaid transaction onward to the live feed. Capital One uses the posted date and matches a unique same-amount transaction posted one day later in Plaid after checking exact dates. Citi's export has no card number, so the user selects the linked Citi card. The importer ignores the member name. Card payments are transfers and merchant credits reduce spending. Re-importing a file skips records already saved. Later matching Plaid entries count once in reports. Files are read on-device. The import never updates balances or sync cursors.

## 021 · Fidelity statement balances

A prepared CSV can add month-end Fidelity investment balances from the portfolio summaries. The import matches each masked number to one linked Fidelity investment account and saves statement balances on the device. The Fidelity history shows the combined balances and account count from each statement. Statement balances are included in encrypted backups and kept apart from current balances, overall net worth, and transaction-based income and spending.
