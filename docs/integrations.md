# Integrations

Routes for each data source, all with a $0 option. See decisions 007 and 015.

| Source | Route | Phase | Status |
|---|---|---|---|
| iPhone Health (steps, sleep) | iOS Shortcut opens `#/log/...` links | 1–2 | planned |
| SoFi, Discover | Plaid through the stateless bank proxy in `worker/` | 2 | real-bank sync requires the free-tier setup below |
| Ledger | file import | 2 | planned |
| Fitbit Air | Google Health API (own Google Cloud project, PKCE) via Worker | 2–3 | check 7-day token expiry in testing mode |
| Calendar | iCloud/Google, personal only | 3 | planned |
| GitHub, Spotify | direct from the app (PKCE) | 3 | planned |

Setup steps for each source are added here when it's built.

## Banks

Real-bank sync is disabled by default. The app removes credentials from older releases and preserves previously downloaded records. Removing a local credential does not revoke the financial institution’s authorization. If you connected a real account previously, remove OneLife from [Plaid Portal](https://my.plaid.com/) or revoke access in your bank’s connected-app settings.

### Optional Sandbox setup

Sandbox is for synthetic accounts in OneLife’s **Sample data** mode.

1. Set `ALLOWED_ORIGIN` and `OAUTH_REDIRECT_URI` in `worker/wrangler.toml` to match the test app. Register the redirect URI in the Plaid dashboard if you are testing OAuth.
2. Deploy `worker/` with Wrangler and configure `PLAID_CLIENT_ID`, the **Sandbox** `PLAID_SECRET`, and an independent `APP_KEY` created with `openssl rand -hex 32`. Use your password manager and Wrangler secret prompts. For an existing deployment, replace the old proxy key and Production secret. The updated Worker rejects the old API routes.
3. Set the GitHub Actions repository variable `BANK_SANDBOX_PROXY_URL` to the exact HTTPS origin of the Sandbox Worker, or pass the environment variable when building locally. A build without this setting has banking network access disabled.
4. In OneLife, open Settings, enable **Sample data**, enter the Sandbox app key under **Banks**, and choose **Connect a Sandbox bank**. Use synthetic Plaid credentials such as `user_good` and `pass_good`.


### Optional live sync on free plans

Confirm **Workers Free** in Cloudflare and **Trial** in the Plaid Dashboard before configuring live sync. A Plaid Trial supports at most 10 production Items total, including duplicate links and removed Items. Keep the Trial plan and leave production sync disabled if the dashboard shows a paid plan or Trial access is unavailable. If you ever need to upgrade, revoke OneLife’s Items through Plaid and remove the Worker’s `REAL_BANK_TRIAL_CONFIRMED` secret first. Plaid Transactions can begin accruing subscription charges on existing Items after an upgrade.

1. Deploy the default `worker/` environment to retire the legacy proxy routes. Deploy the separate live environment with `npx wrangler@4 deploy --env production` from `worker/`. This uses a SQLite-backed Durable Object on Workers Free.
2. Set `PLAID_CLIENT_ID` and the live `PLAID_SECRET` as **Worker secrets** with `npx wrangler@4 secret put NAME --env production`. Set two independently generated secrets using `openssl rand -hex 32`: `REAL_BANK_OWNER_KEY` and `PLAID_TOKEN_ENCRYPTION_KEY`. Save both in your password manager. Only the owner key is entered in OneLife. Rotating the owner key invalidates open sessions. Preserve the encryption key while any live connections exist.
3. Register the exact HTTPS `OAUTH_REDIRECT_URI` in the Plaid Dashboard. Once both free plans are confirmed, set the production Worker secret `REAL_BANK_TRIAL_CONFIRMED` to `yes`.
4. After verifying the live Worker, set the Pages repository variable `BANK_REAL_PROXY_URL` to its exact HTTPS origin and wire that variable into the Pages build in the deploy workflow, which currently passes an empty value for phone testing. Deploy the Pages app. In its normal mode, open **Settings → Banks** and unlock bank sync with the owner key. The browser holds the resulting 30-minute session in that tab. A fresh tab requires the key again.
5. Verify the deployment from your iPhone. Connect one real institution, check that balances and transactions match, and check the session lock and disconnect flow before expanding. Revoking a live connection uses up the original Trial slot permanently, so use Sandbox for repeat disconnect tests.

The Worker stores an opaque connection ID and encrypted Plaid access token. The browser sees the opaque ID, short-lived Link and session tokens, and the balances and transactions needed for the app. The Worker keeps no downloaded balances or transactions. If the device is replaced, unlock sync again to recover the existing connections without spending additional Trial slots.
