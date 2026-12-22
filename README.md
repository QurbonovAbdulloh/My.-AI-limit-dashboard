# AI Limit Dashboard

One private page that shows the usage limits of two Claude accounts side by side. A small Chrome extension in each Chrome profile reads that account's figures **only when you click Refresh** and sends the numbers to the page.

- `SPEC.md`: what it does and the rules behind every number
- `PLAN.md`: stages and how to check each one
- `mockup.html`: clickable picture with sample data

## What gets sent and stored

Only: account name you chose, a random install id, read time, 5-hour %, weekly %, their reset times, an optional one-model weekly %, optional Duet credit left, and "ok" or the reason a refresh failed. Never cookies, sign-in, chats, names or email. The dashboard refuses any other field.

## 1. Test the reading first (Stage 1)

See PLAN.md › Stage 1. You only need Chrome and the `extension` folder.

## 2. Put the code on GitHub

From this folder, on your computer:

```bash
git init
git add .
git commit -m "AI limit dashboard and extension"
git branch -M main
git remote add origin https://github.com/QurbonovAbdulloh/My.-AI-limit-dashboard.git
git push -u origin main
```

(If the repo already has files, push to a new branch instead: `git push -u origin first-build`.)

## 3. Put the dashboard on Railway

1. Railway › **New Project** › **Deploy from GitHub repo** › choose `My.-AI-limit-dashboard`.
2. In the same project: **+ Create** › **Database** › **PostgreSQL**.
3. Make three random keys. In a terminal run this three times and keep the results:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
4. Open the app service › **Variables** › add:

   | Name | Value |
   |---|---|
   | `DASHBOARD_PASSWORD` | the password you want to type on the login page |
   | `EXTENSION_KEY` | random key 1 |
   | `SESSION_SECRET` | random key 2 |
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (Railway offers it as a reference) |

5. App service › **Settings** › **Networking** › **Generate Domain**. That address is your dashboard.
6. Open it: you should see the login page. If the deploy log says "Missing environment variables", step 4 isn't complete.

## 4. Connect the extension in each Chrome profile

1. `chrome://extensions` › Developer mode on › **Load unpacked** › choose the `extension` folder (once per profile).
2. Click the extension. Fill in:
   - **Dashboard address:** the Railway address from step 3.5
   - **Secret key:** the same value as `EXTENSION_KEY`
   - **Account name:** for example `Account A` in profile 1, `Account B` in profile 2
3. Click **Save**, then **Allow** when Chrome asks.
4. Click **Refresh**. The popup says "Sent ✓". Open the dashboard to see it.

If you ever change `EXTENSION_KEY` on Railway, paste the new one into both extensions.

## For developers

```bash
npm install
npm test                                   # unit tests
TEST_DATABASE_URL=postgres://... npm test  # also runs the full server test against a real Postgres
```

Run locally: copy `.env.example` to `.env`, fill it in, then `node --env-file=.env server/index.js`.
