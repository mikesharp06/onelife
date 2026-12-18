# Integrations

Routes for each data source, all with a $0 option. See decisions 007 and 015.

| Source | Route | Phase | Status |
|---|---|---|---|
| iPhone Health (steps, sleep) | iOS Shortcut opens `#/log/...` links | 1–2 | planned |
| SoFi, Discover | Plaid Trial plan (free, 10 connections for life) via the stateless bank proxy in `worker/`; file import as a fallback | 2 | built; setup below |
| Ledger | file import | 2 | planned |
| Fitbit Air | Google Health API (own Google Cloud project, PKCE) via Worker | 2–3 | check 7-day token expiry in testing mode |
| Calendar | iCloud/Google, personal only | 3 | planned |
| GitHub, Spotify | direct from the app (PKCE) | 3 | planned |

Setup steps for each source are added here when it's built.

## Banks: Plaid through your own proxy

**What it can do:** read balances and transactions. Nothing else. The proxy (`worker/src/index.ts`) only allows five Plaid calls (create a Link token, exchange it, read accounts, sync transactions, remove a connection) and always requests only the `transactions` product. It has no storage and logging is off. Tests in `worker/test/` check the allowlist.

**Budget your 10 connections.** The Plaid Trial allows 10 bank connections for the life of your Plaid team, and removing one doesn't free its slot. Sandbox connections don't count. Reconnecting after a password change uses update mode (the **Reconnect** button), which doesn't use a new slot.

### 1. Plaid dashboard (your personal team, never a work one)
1. **Team Settings → Keys:** note your `client_id`, the **Sandbox** secret and the **Production** secret.
2. **Developers → API → Allowed redirect URIs:** add `https://mikesharp06.github.io/onelife/oauth.html`. Banks that use their own sign-in screen (OAuth) send you back here.

### 2. Deploy the proxy (Cloudflare, free)
Sign up at cloudflare.com with your personal email. Then, in a terminal on your Mac:

```sh
cd worker
npx wrangler@4 login                  # opens the browser once
npx wrangler@4 deploy                 # prints your address: https://onelife-bank.<you>.workers.dev
openssl rand -hex 32                  # your app key: save it in your password manager
npx wrangler@4 secret put APP_KEY         # paste the app key
npx wrangler@4 secret put PLAID_CLIENT_ID # paste client_id
npx wrangler@4 secret put PLAID_SECRET    # paste the SANDBOX secret for now
```

Type secrets only into these prompts. Never paste them into a file in this repo or into a chat.

### 3. Test with fake data (sandbox)
On your phone: **Settings → Banks**, enter the proxy address and app key, then **Connect a bank**. Pick any bank and sign in with `user_good` / `pass_good`. Accounts and transactions should appear on Money. Then **Disconnect** it (Delete them).

### 4. Switch to your real banks
1. In `worker/wrangler.toml`, set `PLAID_ENV = "production"`. Then run `npx wrangler@4 secret put PLAID_SECRET` with the **Production** secret, and `npx wrangler@4 deploy`.
2. On your phone: **Connect a bank** → SoFi, then again → Discover (or Capital One if Discover has moved there).
3. Compare the balances with the bank apps. Tap **Refresh** twice and check there are no duplicates.

### If something goes wrong
- **"The app key doesn't match the proxy"**: re-enter the app key in Settings → Banks.
- **"needs sign-in"**: tap **Reconnect** and sign in to the bank again.
- **The bank sends you back to Safari instead of OneLife** after its own sign-in: tell me. iOS may not return OAuth redirects to Home Screen apps, and the fix is to finish the connection in the app another way.
- **Revoke everything:** Disconnect in OneLife, remove OneLife at [my.plaid.com](https://my.plaid.com), or change your bank password. Deleting the Worker (`npx wrangler@4 delete`) cuts the app off completely.
