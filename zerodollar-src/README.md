# ZeroDollar

<p align="center"><img src="logo.png" alt="ZeroDollar" width="320"></p>

A self-hosted zero-based budget for Umbrel. Give every dollar a job, log spending in seconds, and reconcile against your bank statement each month. No accounts, no cloud, no subscription.

ZeroDollar is an independent community app. It is not affiliated with, endorsed by, or connected to Ramsey Solutions, EveryDollar, or Umbrel, and it does not give financial advice.

**What it does**
- Monthly zero-based budget: income, groups and categories, "Left to budget" counting down to zero, copy last month's plan
- Quick add: a one-line entry such as `45.20 kroger groceries`, `yesterday 12 chipotle`, `+2400 paycheck`; split transactions; transfers between accounts; remembers each payee's usual category
- Bank statement reconcile: upload a CSV or OFX/QFX file; transactions are matched automatically by amount, date and payee; tips and fees are offered as suggestions; anything missing can be added in one click; manual matching for the rest; compares your balance to the bank's ending balance; duplicate uploads are detected
- Funds (sinking funds) with goals, bill due dates, debt snowball or avalanche payoff planner with payoff dates and interest saved
- Business Mode (Settings): a Dashboard that opens first, with money in vs money out by month, net income and margin, a balance sheet (assets and liabilities), year-to-date giving and savings as a share of income, changes against last month and last year, top spending, where your income goes, bills coming up, this month's budget, the next paycheck, debt and Bitcoin. Widgets can be shown or hidden, reordered and made wide
- Weekly bills: any bill can repeat monthly on a due day, every week, or every 2 weeks on a weekday; the month's plan is split evenly across those dates (for example $500 over five Fridays is $100 each)
- Real month calendars for picking pay days and due days; each budget group shows its percentage of planned income
- This paycheck: set a pay schedule (every week or every 2 weeks, on your payday) and see what to do with each check (two incomes paid on the same day show as one combined check): bills to pay before the next payday, money to set aside for bigger bills, spending money for the week and what's left over, with tick boxes as you go
- Paycheck Planning: planned paychecks and bills on a dated schedule with a running balance, an editable buffer, and a Risk of Overspending check; move a bill's date for one month or every month
- Insights: spending totals (pie), spending details by month, monthly income and income vs. spent, for year to date, the past 3/6/9/12 months, or any year
- Net worth: assets and debts with goals, a monthly history and CSV export; account balances, Bitcoin and tracked debts are counted automatically so nothing is entered twice
- Bitcoin tracker: public addresses, xpub/ypub/zpub keys, and Bitkey-style 2-of-3 wallet descriptors (never seed phrases or private keys, which are refused), or a manual amount. Lookups use mempool.space by default; set the address of your own Mempool app on Umbrel to keep them on your network
- Import from EveryDollar: Settings, Import. Use the "Budget Items" CSV (columns Group, Item, Planned, Spent, Remaining), one month at a time. Debt balances come from Remaining; interest rates and due days are not in EveryDollar's file
- Delete a month (Budget page, bottom): removes its plan and, if you choose, its transactions and the bank statements ending in it; you type the month to confirm
- Due this week list on the Budget page; every item and group can be renamed, moved, given a due day or pay days, and reordered
- Optional password (scrypt hash, 30-day sign-in, lockout after repeated wrong tries). The home-screen widget stays open because Umbrel calls it without a cookie; it shows only the left-to-budget total. If you forget the password, delete `private.json` in the app data folder and restart; the budget is untouched
- ntfy reminders: weekly (review transactions) and monthly (reconcile and set up next month), each sent once at or after the time you choose while the app is running. Use your own ntfy server or ntfy.sh with a private topic; an optional access token is kept in `private.json`, which is not part of backups
- Group colors you pick on the Budget page are reused on Insights; each income has a calendar for its pay days; signature-style household name; Daylight and Midnight looks
- JSON backup and restore, CSV export, daily snapshots, Umbrel home-screen widget

## Install
Umbrel Settings → App Store → ⋯ → Community App Stores → add `https://github.com/PatriotCrypto/umbrel-patriot-apps`.

## Notes
- All data stays on your Umbrel in `${APP_DATA_DIR}/data/zerodollar.json` (stored unencrypted; rely on your node's disk encryption and Umbrel login). Daily snapshots of the last 14 days are kept in `backups/`.
- Bank files are parsed on your server. PDF statements are not supported; use your bank's CSV or OFX/QFX export.
- Money is stored as whole cents. Do not expose the app port directly; Umbrel's login protects the UI.

## Development
```
cd app && npm install && DATA_DIR=./data node server.js   # http://localhost:3973
npm test
```

Bundled fonts: Inter, IBM Plex Mono and Source Serif 4 (SIL Open Font License; see `app/public/fonts`).

MIT licensed.
