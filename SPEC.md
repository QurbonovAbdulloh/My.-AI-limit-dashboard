# AI Limit Dashboard: SPEC

Version 2 · 22 Dec 2026 · Status: **approved by Abdulloh on 22 Dec 2026**, with the three decisions below (rows 9 to 11)

## 1. Purpose and user

Abdulloh has two Claude Pro accounts, each signed in on its own Google account and its own Chrome profile. Today he has to open Settings > Usage in each profile to see how much is left.

This tool puts both accounts' limits on one private page, so that in a few seconds he can decide **which account to work in right now**, and see when each limit resets.

- **User:** Abdulloh only. One person, no team.
- **Devices:** the dashboard opens on phone and computer. The extension runs in Chrome on his computer, one copy in each of the two Chrome profiles.

How it works, in one line: he clicks **Refresh** in the extension popup in each Chrome profile, the extension reads that account's figures from Claude's Usage page and sends only the numbers to his dashboard on Railway, and the dashboard shows the latest figures plus a history of every refresh.

## 2. Decisions made

| # | Question | Decision |
|---|---|---|
| 1 | What is built | A Chrome extension + a private web dashboard |
| 2 | First screen | Both accounts side by side (stacked on a phone) |
| 3 | Where the dashboard lives | A private web page on Railway (Hobby plan), works on phone and computer |
| 4 | When figures update | Only when Abdulloh clicks **Refresh** in the extension popup. No automatic syncing, no timer |
| 5 | Where the Refresh button is | In the extension popup, one click in each Chrome profile |
| 6 | What is stored | The latest reading per account + a history log of every refresh (charts come later) |
| 7 | Protection | One password to open the dashboard + a secret key in the extension, so only his extension can send data |
| 8 | Code location | GitHub repo `QurbonovAbdulloh/My.-AI-limit-dashboard` |
| 9 | When the dashboard shows new figures | It loads the saved readings when opened and again when he switches back to its tab. It never asks Claude for anything itself |
| 10 | A weekly limit for one model only | Shown as an optional third bar, only when the Usage page shows one |
| 11 | Two profiles using the same account name | The extension popup warns him after a refresh, so he can rename one |

## 3. MVP

**In:**

- Extension popup: account label, **Refresh** button, result of the last refresh, small settings form (dashboard address, secret key, account label).
- Dashboard login page (one password).
- Dashboard main page: two account cards side by side, each with:
  - 5-hour limit: % used, a bar, reset time and "resets in …"
  - Weekly limit: % used, a bar, reset time and "resets in …"
  - Weekly limit for one model (for example Opus), **only if the Usage page shows one**
  - Claude Duet credit left, **only if the account shows it** (see 4.4)
  - "Last refreshed …" and a stale warning when the data is old
- A short "Better to use now" line that names the account with more room (rule in 4.5).
- History section: a table of every refresh, newest first, filter by account.
- Light and dark theme (follows the device).

**Out (later):** charts, automatic refresh, alerts (Telegram or browser), a third account, refresh from the dashboard itself, export to Excel.

## 4. Working rules

### 4.1 Reading the figures

- The extension reads the figures **exactly as Claude shows them** on Settings > Usage for the account signed in to that Chrome profile. It does not calculate usage itself.
- How it reads them (the Usage page itself, or the internal data request that page uses) is decided in Stage 1 after a real test. See section 11.
- The extension sends **numbers and times only**. It never reads, stores or sends cookies, the sign-in, chats or the account's email.

### 4.2 What one reading contains

| Field | Example | Required |
|---|---|---|
| Account label | `Account A` | yes |
| Read time | 22 Dec 2026, 14:05 | yes (set by the extension) |
| 5-hour limit, % used | 42 | yes |
| 5-hour limit, reset time | 22 Dec 2026, 16:40 | yes |
| Weekly limit, % used | 18 | yes |
| Weekly limit, reset time | 27 Dec 2026, 09:00 | yes |
| One-model weekly limit: name, % used, reset time | Opus, 30, 27 Dec 2026, 09:00 | no: empty when the page doesn't show one |
| Duet credit left (USD) | 312.40 | no: empty when the account doesn't show it |
| Status | `ok` or `error` + a short reason | yes |
| Install id | a random code the extension makes once, to spot two profiles with the same name | yes (no personal data in it) |

A reading with status `error` carries no numbers. It only records that the attempt failed and why.

### 4.3 How each number on the dashboard is worked out

- **% used** = the number Claude showed, rounded to a whole number. Never added up, averaged or estimated.
- **Bar length** = % used. Bar color: green below 50%, amber 50–79%, red 80% and above.
- **"Resets in"** = stored reset time minus the current time on the device, shown as `2h 14m` (under 24 hours) or `4d 19h` (24 hours or more).
- If the reset time has **already passed**, the card does not guess a new value. It shows "Reset at 16:40. Refresh to see the new figure" and the bar turns grey.
- **Stale:** a card is marked stale when its last good reading is more than **3 hours** old. It shows "Last refreshed 4h ago" in amber.
- Times are shown in the viewing device's time zone (Tashkent, UTC+5, on his devices).

### 4.4 Claude Duet credit

Settings > Usage shows the Duet credit only for some accounts and only while the offer runs. So this field is optional:

- If the extension finds it, it sends the amount left in USD.
- If not, the card shows "Duet credit: not shown for this account" in grey. This is not an error.

### 4.5 "Better to use now" line

- Shown only when **both** accounts have a good reading that is not stale.
- An account with a weekly limit of 90% or more is left out.
- Of the rest, the one with the **lower 5-hour %** is named. If they are equal, the one with the lower weekly % is named.
- If both are left out, the line says "Both accounts are close to their weekly limit."
- If either card is stale, empty or failed, or one of its reset times has already passed, the line says "Refresh both accounts to compare them."
- If both are still equal, the first account (left card) is named.

### 4.6 History

- Every refresh attempt, good or failed, adds one row: time, account, 5-hour %, weekly %, Duet credit, status.
- Newest first, 20 rows per page with "Show more", filter: All / Account A / Account B.
- History is kept until deleted. One row is tiny, so even 10 refreshes a day for years stays small.

## 5. Data stored, and data never stored

**Stored on the dashboard server:**

- The readings from 4.2, for both accounts.
- Nothing else about the accounts.

**Stored in the extension (in that Chrome profile only):**

- Dashboard address, secret key, account label, the result of its last refresh.

**Never stored or sent anywhere:**

- claude.ai cookies, session or sign-in details
- the account email, name or Google account
- chat titles or content
- the dashboard password in the extension

## 6. Error cases

| Case | What the extension shows | What the dashboard shows |
|---|---|---|
| Not signed in to claude.ai in this profile | "Not signed in to Claude in this profile. Sign in and try again." Sends an `error` reading. | Card keeps the last good figures, plus "Last refresh failed at 14:02: not signed in" |
| Usage page changed and figures can't be read | "Couldn't read the usage figures. Claude may have changed the page." Sends an `error` reading. | Same as above, with "couldn't read figures" |
| Only some figures found (for example no weekly limit) | Sends nothing, shows which figure was missing | Nothing changes |
| Duet credit not shown | Normal result | "Duet credit: not shown for this account" |
| Dashboard can't be reached (no internet, Railway down) | "Couldn't reach your dashboard. Nothing was saved." Retry button | Nothing changes |
| Wrong or missing secret key | "Dashboard refused the data: check the secret key in settings." | Nothing changes, the server logs the refused attempt |
| Settings not filled in yet | Popup opens on the settings form | n/a |
| Account never refreshed | n/a | Empty card: "No data yet. Open Chrome profile for this account and click Refresh in the extension." |
| Reset time passed since last refresh | n/a | "Reset at 16:40. Refresh to see the new figure", grey bar |
| Wrong password on login | n/a | "Wrong password." After 5 wrong tries, login is locked for 15 minutes |
| Refresh clicked twice quickly | Button is disabled while a refresh runs | One row only |
| Another Chrome profile already uses this account name | Data is saved, plus a warning: "Another Chrome profile also sends as 'Account A'. Rename one of them in Settings." | Both profiles' readings land on one card until renamed |

## 7. Permissions, security and cost

- **Dashboard login:** one password, kept as a Railway environment variable (a setting stored on Railway, not in the code). After login the browser stays signed in for 30 days. A **Log out** link is on the page.
- **Extension secret key:** a long random key, kept as a Railway environment variable and pasted once into each extension's settings. Every reading must carry it, or the server refuses it.
- The dashboard only accepts readings through HTTPS (the secure version of a web address).
- The page tells search engines not to list it.
- No secret is ever written to GitHub.
- The extension asks Chrome only for access to claude.ai and to his dashboard address, nothing else.
- **Cost:** no AI or paid API is used. The dashboard is a small app that should fit inside the Railway Hobby plan's included usage, with no extra cost.

## 8. Acceptance tests (Abdulloh can do these by hand)

| # | Do this | Expected result |
|---|---|---|
| 1 | Open the dashboard address in a private window | Login page, no figures visible |
| 2 | Enter a wrong password | "Wrong password." No figures |
| 3 | Enter the right password | Main page with two cards. Before any refresh: both empty with the "No data yet" text |
| 4 | In profile A, open claude.ai Settings > Usage and note the 5-hour % and weekly %. Click Refresh in the extension | Popup says "Sent" with the same two numbers. Dashboard (after reload) shows the same numbers on card A, and "Last refreshed just now" |
| 5 | Do the same in profile B | Card B matches profile B's Usage page. "Better to use now" names the account with the lower 5-hour % (rule 4.5) |
| 6 | Compare the reset times on the cards with the Usage pages | Same day and time |
| 7 | Open History | Two rows, one per account, values match the cards |
| 8 | Change one character of the secret key in profile B's extension settings, click Refresh | Popup: "Dashboard refused the data: check the secret key". No new history row |
| 9 | Sign out of claude.ai in profile A, click Refresh | Popup: "Not signed in…". Card A keeps old figures and shows the failed attempt. History has an error row |
| 10 | Open the dashboard on the phone | Cards stacked one under the other, all text readable without zooming |
| 11 | Wait 3+ hours without refreshing, reload the dashboard | Both cards show the amber stale warning, the "Better to use now" line asks to refresh both |
| 12 | Look in the GitHub repo | No password or secret key anywhere in the files |

## 9. Later stages

1. Charts of 5-hour and weekly % over time from the history.
2. An optional alert (Telegram) when a weekly limit passes 80%.
3. Optional automatic refresh, if he changes his mind.
4. A third account.
5. Delete old history from the dashboard.

## 10. Assumptions (decided without asking)

1. The extension sends **only numbers and times**, never cookies, the sign-in or the account email.
2. Each account is named by a **label set once in the extension settings** (`Account A`, `Account B`, or any name he types), not by reading the email from Claude.
3. Each card shows **when it was last refreshed** and flags data older than **3 hours** as stale.
4. Bar colors: green below 50%, amber 50–79%, red 80%+.
5. Duet credit is **optional**: Settings > Usage doesn't always show it.
6. A failed refresh is also saved to history, so he can see when reading broke.
7. The "Better to use now" line follows rule 4.5 (lower 5-hour %, skip accounts at 90%+ weekly).
8. History is kept until deleted; 20 rows per page.
9. Login stays valid for 30 days; 5 wrong passwords lock login for 15 minutes.
10. The dashboard loads the saved readings when it is opened and again when he switches back to its tab, so a refresh from the extension shows up without pressing anything. It never asks Claude for anything itself, so this is not automatic syncing.
11. Runs on the Railway Hobby plan with no extra cost and no AI API.
12. The dashboard shows a card for every account name it has received, side by side. With two profiles that means two cards.

## 11. What must be tested before building

**Biggest risk: how the extension reads the figures.** Claude has no official public API for these limits. There are two possible ways, and both are unofficial, so Claude can change them without notice:

- **A. Read the Usage page itself** (the extension opens claude.ai Settings > Usage in the background and reads the text). Closer to what he sees, but breaks if the page layout or wording changes.
- **B. Use the internal data request that the Usage page makes** (the extension asks claude.ai for the same data, using the existing sign-in in that profile, without ever touching the cookies itself). Cleaner numbers and exact reset times, but the request's address and format can change at any time.

Stage 1 must do **one real read in each Chrome profile** with throwaway code and answer:

1. Can the extension get the 5-hour %, weekly % and both reset times? With which method?
2. Are the reset times exact (date and time) or only text like "in 3 hours"?
3. Does the Duet credit appear, and in what form?
4. Do both accounts give the same format?

If neither method works reliably, we stop and decide together (for example, a manual "copy from page" helper) before building the dashboard.

## Changes after the first test (22 Dec 2026)

- **5-hour window not started.** When an account hasn't sent a message in the last 5 hours, Claude returns the 5-hour limit with no reset time (or as null). That now counts as a good reading: 0% used, "Not started". A missing 5-hour field is still an error. If the 5-hour value can't be read, the popup's details show its shape (keys and types only).
- **Every figure on Settings > Usage is shown** on each account's card and in history: the 2x badges on the 5-hour and weekly limits, holiday usage (multiplier and end date), the free limit reset offer and its deadline (shown only, never pressed), Claude Duet credit $used / $limit with its reset time, and the Duet 24-hour limit $used / $limit with its reset time.
- These extra figures are read from the Usage page text (way 2), so each Refresh briefly opens that page in a background tab. The two main limits still come from way 1 when it has them. The popup's details list every field of Claude's usage answer (keys and types only), so the extras can later be read from it instead.
