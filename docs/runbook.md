# Runbook

## First deploy to GitHub Pages
1. **Recommended:** create a separate free GitHub account for OneLife (e.g. `onelife-yourname`). Personal accounts only, never work accounts.
2. Create a **public** repo named `<account>.github.io` (served at the root path; best) or any name (served at `/<repo>/`).
3. Push this repo to it: `git remote add origin https://github.com/<account>/<repo>.git && git push -u origin main`.
4. In the repo: Settings → Pages → Build and deployment → Source: **GitHub Actions**.
5. Optional: Settings → Secrets and variables → Actions → New secret `PRIVATE_TERMS` = comma-separated words that must never appear in the repo (your name, email, account numbers). CI fails if any appear.
6. The **Check and deploy** workflow runs on every push to `main`. The site address is shown on the workflow run.

> **Never rename the account or repo after you start using the app.** iOS ties your data and your Face ID passkey to the address. If you must, export first and import at the new address.

## Install on iPhone
1. Open the site in **Safari**.
2. Share → **Add to Home Screen** → Add.
3. Open OneLife from the Home Screen (not Safari: the home-screen app is exempt from Safari's 7-day data purge).
4. Settings → **Turn on Face ID lock** (optional).
5. Settings → On this phone: "Installed as app: Yes" and "Protected storage: Yes".

## Back up
Settings → **Export backup** → Save to Files → iCloud Drive. Do it at least monthly; the app reminds you after 30 days. The file contains no integration tokens.

## Move to a new phone / restore
1. On the new phone, install as above.
2. Settings → **Import backup** → pick the file → check the record count → **Replace with backup**.
3. Wrong file? **Undo last import** restores what was there.
4. Reconnect any integrations (their tokens never leave the old phone).

## Updates
When a new version is deployed, the app shows "A new version of OneLife is ready". Tap **Update** when convenient. The build version is at the bottom of Settings.

## Local development
```sh
cd app
npm install
npm run dev          # http://localhost:5173 (Face ID lock works with Touch ID on a Mac)
npm test             # unit tests
npm run e2e          # Playwright smoke tests at iPhone 15 size (first run: npx playwright install chromium)
npm run icons        # regenerate PNG icons from the pixel sprite
```
To try it on your phone before deploying: `npm run build && npx vite preview --host`, then open the Mac's address. Passkeys and service workers need HTTPS, so full testing on the phone needs the deployed site.

## Banks on a new phone
Bank connections don't move with a backup: the access tokens are tied to the old phone and never exported. After restoring, go to **Settings → Banks**, enter the proxy address and app key (from your password manager), and tap **Reconnect** or **Connect a bank**. On the old phone, Disconnect first if you can, since each new connection uses one of Plaid's 10 Trial slots.
