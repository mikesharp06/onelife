# OneLife

Single-user personal-life tracker for **Health, Finance (Money), and Fun**. Installable PWA, iPhone first. Its purpose is to make tracking life feel fun and calm.

[OneLife-SPEC.md](OneLife-SPEC.md) is the original spec. **[docs/decisions.md](docs/decisions.md) records where we've departed from it, and decisions win over the spec.** Read both before starting a phase.

## Hard rules

- **Everything free.** No paid services. If a feature needs one (Plaid production, Anthropic API, an app subscription), stop, flag the cost and offer the free alternative.
- **Data lives only on the phone.** IndexedDB in the browser. No server stores user data. Proxies must be stateless, except the approved encrypted token store for Plaid production (decision 017).
- **Public repo, so no personal data in it.** No real names, accounts, exports, bank files or samples. Tests use synthetic data. `scripts/check-no-personal-data.mjs` must pass.
- **Personal infrastructure only.** Never use or reference the user's employer, work accounts or work calendar.
- **The site address never changes.** Data and the passkey are tied to the origin.
- **One phase at a time.** Plan mode at the start of each phase; wait for approval and sign-off.
- **Ask before adding any dependency** not listed below.
- **Stop and say so** if something in the spec is impossible or a bad idea. Don't quietly work around it.

## Principles

1. Logging takes under 5 seconds: about two taps and a number.
2. Honest insights: stats first, narrative second; always show n and effect size; never imply causation ("tends to go with").
3. Private by default: data stays on the device; send the least possible to any third party.
4. **Fun, never guilt:** an original 8-bit avatar and rare milestone moments. No XP, streaks, badges, red dots or loss penalties.
5. Every phase ships working.

## Stack

| Layer | Choice |
|---|---|
| App | React 19 + Vite + TypeScript in `app/`, hand-written CSS with design tokens |
| Routing | `react-router` `HashRouter` (GitHub Pages can't rewrite URLs) |
| Data | IndexedDB via `dexie` + `dexie-react-hooks` (`app/src/db/schema.ts`) |
| PWA | `vite-plugin-pwa` (prompt-to-update service worker) |
| Charts | d3 (scales/shapes) + rough.js for sketched strokes |
| Fonts | `@fontsource/fraunces`, `newsreader`, `silkscreen`: self-hosted, no CDN |
| Tests | vitest + fake-indexeddb (unit), Playwright Chromium at iPhone 15 viewport (e2e) |
| Lint/format | oxlint, prettier |
| Hosting | GitHub Pages via `.github/workflows/deploy.yml` |

## Conventions

- **Time:** store UTC ISO strings; bucket "days" in `America/Chicago` with `app/src/lib/time.ts` (`toLocalDay`, `localDayBounds`). Never use the device's local time for day logic.
- **Schema changes:** add a new `db.version(n)` block; never edit old ones. If the export shape changes, bump `EXPORT_FORMAT` and add a migration in `app/src/db/backup.ts`. Old backup files must always import.
- **New stores** are added to `EXPORTED_STORES` unless they're device-specific (like `lock`, `snapshot`).
- **All writes go through `app/src/domain/entries.ts`** (UI, Shortcut links and tests alike). Read-modify-write updates use a Dexie transaction.
- **Metrics** are a code registry in `app/src/domain/metrics.ts`; goal math (periods, pace, history, celebrations) is in `app/src/domain/goals.ts`. Weeks start Monday unless the `settings.weekStart` meta says otherwise.
- **Shortcut links** (`#/log/...`) are parsed in `app/src/domain/links.ts`; a `ref` makes them idempotent.
- **Sample data** only ever goes into the separate `onelife-demo` database (`isDemo()`); generator in `app/src/dev/seed.ts`.
- **Overlays** (milestone, sheets) render outside `.page`, which has a transform that would trap them under the nav.
- **Idempotent ingest:** observations will be unique on (metric, source, source_ref); every importer must be safe to re-run.
- **Secrets:** integration tokens go through `app/src/lib/secrets.ts` (non-extractable AES-GCM key) and are never exported.
- **Bank proxy:** `worker/` (Cloudflare Worker, no dependencies, tests run with `node --test worker/test/*.test.ts`). The default Worker uses Plaid Sandbox. A separate production environment uses encrypted Plaid tokens on Workers Free with the Plaid Trial (decision 017). New Plaid calls need an ADR, and money-movement products are never allowed. Bank writes go through `app/src/domain/bank.ts`; the Plaid client is `app/src/domain/plaid.ts`.
- **Face ID lock:** `app/src/lib/lock.ts`, a privacy screen, verified locally.
- **Logging:** never `console.log` amounts, merchants, health values or journal text.
- **Stats rigor (Phase 4):** at least 21 paired days, n + effect size + weak/moderate/strong label, Benjamini–Hochberg, unit tests on synthetic data.
- **Calendar → interactions are suggestions only.**

## Design: "calm pixel zine"

Calm and elegant first; 8-bit, anime and punk as accents.
- Tokens in `app/src/styles/tokens.css`; light "paper" and dark "lamplight". All text pairs meet WCAG AA (the `/design` page prints the ratios live).
- Area accents: Health sage, Money ink-blue, Fun terracotta. **One** punk coral accent for stickers, the avatar's mohawk and milestone moments. Never body text.
- Fraunces for headings and big numbers, Newsreader for body, tabular figures everywhere. Silkscreen pixel font for small labels/tags only, never data. Margin notes are italic serif.
- Index cards, tape, stickers, halftone, subtle paper grain. No glassmorphism, neon gradients or heavy shadows.
- The avatar (`app/src/pixel/sprites.ts`) and pixel icons are original art. Keep it that way: no characters from existing games or anime.
- Motion 150–250 ms; respect `prefers-reduced-motion`.
- Bottom nav: Health · Money · Fun only; `#/` opens the last tab used. Each area page starts with its goals. 44px tap targets, safe-area insets.

## Commands (run in `app/`)

```sh
npm run dev            # dev server, http://localhost:5173
npm test               # vitest unit tests
npm run e2e            # Playwright smoke tests (builds + previews on :4173)
npm run lint           # oxlint
npx tsc -b             # typecheck
npm run build          # production build to app/dist
npm run icons          # regenerate PNG icons from the sprite
npm run check:private  # personal-data guard (also runs in CI)
```

## Docs to keep current

- `docs/decisions.md`: ADR entries; add one for every spec deviation
- `docs/runbook.md`: deploy, install, backup/restore, moving phones
- `docs/integrations.md`: setup per data source
- `docs/shortcuts.md`: iOS Shortcuts setup

## Workflow

- Small, reviewable commits. Never commit secrets or personal data.
- Before finishing a change: `npx tsc -b && npm run lint && npm test && npm run e2e`.
- After those checks pass, deploy completed OneLife changes and verify the live release before reporting completion. Push to `main` for GitHub Pages. If Worker code or configuration changes, deploy the affected Cloudflare Worker and verify it too. Keep Workers Free and Plaid Trial, and preserve existing bank connections and secrets during updates.
