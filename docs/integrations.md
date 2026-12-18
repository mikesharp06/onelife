# Integrations

Nothing is connected yet (Phase 0). Planned routes, all with a $0 option. See decision 007.

| Source | Route | Phase | Status |
|---|---|---|---|
| iPhone Health (steps, sleep) | iOS Shortcut opens `#/log/...` links | 1–2 | planned |
| SoFi, Discover | Teller free dev tier via stateless Cloudflare Worker; CSV/OFX import as fallback | 2 | to verify bank support |
| Ledger | file import | 2 | planned |
| Fitbit Air | Google Health API (own Google Cloud project, PKCE) via Worker | 2–3 | check 7-day token expiry in testing mode |
| Calendar | iCloud/Google, personal only | 3 | planned |
| GitHub, Spotify | direct from the app (PKCE) | 3 | planned |

Setup steps for each source are added here when it's built.
