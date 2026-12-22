# AI Limit Dashboard: PLAN

Read together with `SPEC.md` (what and why) and `mockup.html` (how it looks).

## Current stage: 1

The code for the dashboard and the extension is already written (Abdulloh asked for both at once on 22 Dec 2026). What is **not** known yet is whether the extension can read the real Claude Usage page. So:

**Do Stage 1 only, then stop and report the results.** Do not deploy, refactor or add features until Stage 1 passes.

## Working rules (for Claude Code and for anyone changing this project)

1. One stage at a time. Finish it, let Abdulloh check it, then go on.
2. Explain everything to Abdulloh in simple language (he is not a programmer). He writes English in this project, Uzbek elsewhere.
3. Run `npm test` and the stage's checks before saying something works. Say plainly what was not checked.
4. Ask before installing any new package.
5. Secrets (password, keys, database address) live only in environment variables, never in git. `.env` is in `.gitignore`.
6. Commit after each stage that Abdulloh confirmed works.
7. If the same bug survives three fix attempts, stop and offer him options instead of trying a fourth.
8. If SPEC, PLAN and mockup disagree, ask him which one is right.
9. The extension must never send or store cookies, tokens, chats, names or emails. The dashboard refuses any field it doesn't know (`server/validate.js`); keep it that way.
10. Nothing refreshes automatically. Only a click in the extension reads Claude.

## Decisions made after the spec

| Topic | Decision |
|---|---|
| New data on the dashboard | Loaded on open and when the tab gets focus again; "resets in" timers tick on the page every minute without asking the server |
| One-model weekly limit | Optional third bar, only when Claude shows it |
| Same account name in two profiles | The dashboard notices (by a random install id) and the popup shows a warning |
| Test read | The popup's **Show details › Test read (sends nothing)** reads the figures and shows them, without sending. It works before Settings are filled in. This is the tool for Stage 1 |
| Partial read (one limit found) | Nothing is sent, the popup says which figure is missing |
| Duet credit | Taken only from an amount described as *left/remaining*, never from a *used* amount |
| A % shown as "left" on the page | Turned into % used (100 − left) |
| History rows | Every attempt, good or failed, one row |

## Mockup guide

`mockup.html` is a picture of the product, not part of it.

- **Product:** the dashboard page (login, two cards, "Better to use now" line, history table) and the extension popup (Refresh, result, settings).
- **Demo only:** the purple "Mockup controls" bar, the fake Chrome windows, the "next refresh result" pickers, the frozen clock and all numbers.

## Technology

| Part | Choice | Why |
|---|---|---|
| Dashboard server | Node.js 20+ with Express | Small, well known, runs on Railway with no setup |
| Database | Railway Postgres | Survives redeploys; Railway adds it in two clicks and gives `DATABASE_URL` |
| Dashboard page | Plain HTML, CSS and JavaScript | No build step, nothing to break |
| Login | One password, signed cookie for 30 days, lock after 5 wrong tries | Single user; no account system needed |
| Extension | Chrome Manifest V3, plain JavaScript | What Chrome requires today |
| Tests | Node's built-in test runner | No extra packages |

Packages: `express`, `pg`. Nothing else.

### Files

```
server/      dashboard server (index.js starts it)
  config.js    reads environment variables, refuses to start without them
  auth.js      login cookie, lockout, key check
  validate.js  checks every reading; unknown fields are refused
  db.js        table and queries
  app.js       pages and endpoints
public/      dashboard page (index.html, app.js, rules.js, styles.css)
extension/   Chrome extension (load this folder "unpacked")
  parse.js     turns Claude's answer or page text into numbers  <- the fragile part
  reader.js    way 1 (internal request) then way 2 (Usage page text)
  background.js  runs a refresh, sends to the dashboard
  popup.*      the popup
test/        automatic tests (app.test.js needs a Postgres, see README)
```

## Stages

### Stage 1: one real read in each Chrome profile (riskiest unknown)

**Goal:** prove the extension can read the real figures from Claude in both profiles, before anything goes online.

**What to do** (no Railway, no dashboard needed):

1. In Chrome profile 1, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, choose the `extension` folder.
2. Pin the extension (puzzle icon › pin). Make sure you're signed in to claude.ai in this profile.
3. Open claude.ai **Settings › Usage** in a normal tab and keep it open to compare.
4. Click the extension, then **Show details**, then **Test read (sends nothing)**.
5. Compare and copy the text from the details box into the chat.
6. Do the same in Chrome profile 2.

**Checks:**

| # | Check | Expected |
|---|---|---|
| 1 | Test read result | Green box "Test read worked (way 1)" or "(way 2)" |
| 2 | 5-hour % | Same as on the Usage page (rounded) |
| 3 | Weekly % | Same as on the Usage page |
| 4 | Reset times in the details log | Same day and time as the Usage page shows (the log uses UTC: Tashkent is UTC+5) |
| 5 | One-model weekly limit | Shown if and only if the Usage page shows one |
| 6 | Duet credit | Shown if the Usage page shows credit left; otherwise "not shown" |
| 7 | Profile 2 | Same results with that account's figures |
| 8 | Signed out (optional) | In a profile signed out of Claude: "Test read failed: Not signed in to Claude in this profile" |

**If it fails:** the details log says which way failed and why (status codes, field names, and the page lines that mention % or "reset"). Send that log to Claude Code and change **only `extension/parse.js`** (or the request paths at the top of `extension/reader.js`) until the checks pass. If both ways are blocked (for example Claude shows a check page), stop and decide with Abdulloh; a fallback is a "copy figures from page" button.

### Stage 2: put the dashboard on Railway

Goal: the private page works online. Steps are in README › "Put the dashboard on Railway". Check: SPEC acceptance tests 1 to 3 and 12.

### Stage 3: connect the extensions

Goal: real refreshes reach the dashboard. Fill in Settings in each profile. Check: SPEC acceptance tests 4 to 9.

### Stage 4: phone and daily use

Goal: it's pleasant on the phone and survives a few days of use. Check: SPEC acceptance tests 10 and 11; look at Railway › Usage after a week to confirm the cost stays inside the Hobby plan.

### Later (not now)

Charts from history, Telegram alert at 80% weekly, optional auto refresh, third account, delete old history.
