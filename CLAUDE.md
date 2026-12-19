# Finance Tracker

A free personal finance tracker for Nolan's household and siblings. Replaces an Excel workbook
with three sheets: net-worth snapshots ("General tracking"), categorized bank transactions with a
monthly SUMIFS grid, and a grouped monthly budget.

- **Live site:** https://nolanmueller50-personal.github.io/finance-tracker/
- **Stack:** Vite + React (plain JS/JSX, no router library), Supabase (auth + Postgres), GitHub Pages.
- **Deploy:** push to `main` → `.github/workflows/deploy.yml` runs lint, tests and build, then publishes `dist/`.

## Rules (do not break)

1. **Each user sees only their own data.** Every table has `user_id` (default `auth.uid()`) and an RLS
   policy `user_id = auth.uid()` for select/insert/update/delete. Child tables reference parents by
   `(id, user_id)` composite foreign keys so rows can't point at another user's account/category.
   Any new table must follow the same pattern in `supabase/schema.sql`.
2. **Never use the `service_role` / secret key** anywhere: not in code, `.env`, CI, or scripts.
   The app only uses the publishable (anon) key, which is safe to ship to browsers.
3. **No financial or personal data in git** (the repo is public). `.gitignore` excludes `*.csv`, `*.xlsx`,
   `data/`, `.env`. Test fixtures must be made-up data. The one-time Excel import script lives in
   `data/` (local only, never committed).
4. Mobile-friendly: every page must work at 375px wide (bottom nav, card rows).

## Config

- `.env` (git-ignored): `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`. Template: `.env.example`.
- CI reads the same two names from GitHub repository **variables** (not secrets; they're public).
- Vite `base` is `/finance-tracker/` (GitHub Pages project path). Pages use hash URLs (`#transactions`).
- Supabase → Authentication → URL Configuration: Site URL must be the live site so confirmation and
  password-reset emails link back to it.

## Data model (supabase/schema.sql)

| Table | Purpose |
|---|---|
| `accounts` | name, `type` (checking, savings, retirement, hsa, property, credit_card, loan, mortgage, …). Type decides the net-worth group (`ACCOUNT_TYPES` in `src/lib/finance.js`). |
| `transactions` | signed `amount` (negative = money out), raw bank `description`, short `payee` label, `category_id`, `note`, `fingerprint` (unique per account, for de-duplication), `import_batch_id` (undo). |
| `categories` | `kind`: `income`, `expense`, `savings` (net moved to savings/investments), `ignore` (transfers). |
| `category_rules` | `pattern` (upper-case text contained in description) → `payee` + `category_id`. Longest match wins. Learned automatically when the user categorizes. |
| `budget_items` | monthly line items in groups, optionally linked to a category for budget-vs-actual. |
| `net_worth_snapshots` + `snapshot_balances` | dated balances per account, plus income note, notes, goals text. |
| `import_batches` | one per import; deleting it cascades to its transactions (Undo). |
| `import_profiles` | remembered column mapping per bank file layout (`header_signature`). |
| `settings` | `retirement_goal`. |

## Totals must match the Excel sheet

- Income = sum of income-category amounts. Expense = −sum of expense-category amounts (refunds reduce it).
- Invested = −sum of savings-category amounts ("Investment" minus "Reduction of Savings").
- Net money = income − expense. Net worth (not counting property) = cash + investments − debt;
  total = that + property − mortgage. "Since start of year" compares with the latest snapshot on or before Jan 1.
- Logic lives in `src/lib/finance.js`, tested in `src/lib/lib.test.js`.

## Importing statements (src/lib/importers)

`readFile.js` (CSV via papaparse, XLSX via read-excel-file, OFX/QFX/QBO) → `detect.js` (find header row,
guess column mapping: signed amount / amount + Debit-Credit column / split debit & credit) → user confirms on
`ColumnMapper.jsx` (one card per file column with sample values and a role; roles set by menu, drag, or tap-then-tap;
rules in `importers/mapping.js`, the amount mode follows from the roles chosen)
→ `normalize.js` (`applyMapping`) → `fingerprint.js` → review screen → insert with
`upsert(..., { ignoreDuplicates: true })`. `merchant.js` turns descriptions into merchant keys for rules.
PDF statements: `pdf.js` (pdfjs-dist, loaded only for PDFs) extracts lines, `pdfText.js` parses them into a
Date/Description/Amount table (sign from written sign → running balance → section heading) that goes through the
normal mapping step. Files with an Account column (Mint/Monarch) are split per account in `Import.jsx`, creating
new accounts on import; there is one `import_batches` row per account.
Ending balances (OFX `LEDGERBAL`, a PDF "Ending/New balance" line or running balance, a CSV Balance column) are offered
after the import by `AddToNetWorth.jsx`: `planBalanceUpdate` in `src/lib/balances.js` puts them into a balance update
within 7 days or starts one that carries the other open accounts over; newer updates missing that account get it too.

Spreadsheet trackers (`#tracker`, `TrackerImport.jsx`, `src/lib/importers/tracker.js`): `analyzeWorkbook` finds a balance
grid (dates across or down; totals found by checking which rows sum the rows above, the unexplained part of a total kept
as a "(not split out)" account), a budget list (groups from headings or "Total …" rows) and a transactions sheet. The
transactions go first through the Import page (`handoff.js` passes the File in memory; a tracker's own categories win over
rules), then balances, notes, retirement goal and budget are saved, with Undo. The result is checked against the sheet's
net worth rows. Fixture: `node e2e/make-tracker-fixture.mjs`.

Duplicates (`src/lib/duplicates.js`): exact repeats are skipped on import by fingerprint. `matchExisting` also flags rows a
new file holds that are probably already saved under another description or a date a few days off ("Import anyway" to
keep them), and `#duplicates` (`Duplicates.jsx`, linked from Transactions) lists pairs among saved transactions to remove,
with Undo. Rules: same account and amount, within `DUPLICATE_DAYS`, never two rows of the same import; identical
descriptions only count where both statements cover both dates (two real coffees on either side of where files meet).

Export (Settings → "Download your data", `src/lib/exportWorkbook.js`): `buildWorkbook` lays the data out like the original
workbook (General tracking newest first with "Total …" rows, Transaction tracking with a SUMIFS month grid, Budget with a
Category column, Accounts with type and Open/Closed). Totals are formulas; `addCachedValues` writes each formula's value into
the .xlsx (fflate) so it shows and imports before recalculation. The file must import back unchanged through the tracker import
(`export.test.js` and the `export` scenario check this), so keep `tracker.js` able to read whatever the export writes.

## Getting started & helpers

Dashboard shows `SetupChecklist` until accounts, an import, zero uncategorized, a budget and a balance update exist.
`#categorize` (hidden page) groups uncategorized transactions by store (`groupByStore` in `rules.js`). Budget's
"Fill from my spending" uses `suggestBudget` in `finance.js`; "Compare with what you actually spent" (3/6/12 months, remembered in
localStorage `budgetAverage`) shows each line's category average from `averageSummary` over whole months, with a "Use" button. The menu badge reads `uncategorized` from DataContext
(call `refreshUncategorized()` after changing categories). Installable as a home-screen app: `public/manifest.webmanifest`,
`src/lib/install.js` (no service worker on purpose, so deploys are never cached stale).

## Net worth & budget charts

Net worth "Over time" (`LineChart.jsx`): chips above the chart plus a checkbox swatch per History row toggle lines
(`nw`, `total`, `g:<group>`, `a:<accountId>`, max 8, remembered in localStorage `netWorthChart`); each line keeps its color slot
(`--series-1..8`) when others are hidden. `RetirementPlan.jsx` edits `settings.retirement_goal` and projects with
`projectRetirement` in `src/lib/projection.js`: only investment accounts grow (growth %); savings, checking and debt get
no growth on purpose. Yearly amounts rise by the pay-rise %; future dollars. "Invested per year" defaults to 12 months of
savings-kind categories and "Added to savings" to income − spending − that (`yearlySavingFrom`, history from
`src/lib/history.js`), else snapshot growth of each part. Inputs are saved in `settings.plan` (jsonb) when that column exists, else localStorage `retirementPlan`.
Budget's "Where the money goes" is `DonutChart.jsx`, fed by draft amounts so it changes while typing.

## Browser scenarios (e2e/)

`node e2e/scenarios.mjs [names]` with `E2E_EMAIL`/`E2E_PASSWORD` set to the throwaway test login and
`npx vite preview --port 4173` running. They wipe that login's data first. Fixtures are made-up; regenerate the PDF with
`node e2e/make-pdf-fixture.mjs`. On Windows run Vitest from `F:\` (upper-case drive) or it fails to load.

## Commands

- `npm run dev` – local dev server (http://localhost:5173/finance-tracker/)
- `npm test` – Vitest unit tests · `npm run lint` – ESLint · `npm run build` – production build
- `node data/excel-to-sql.mjs "<workbook.xlsx>" <email>` – one-time history import SQL (local only; script and output are git-ignored)

## Code style

Plain JS + JSX, function components and hooks, no UI library. Shared state in `src/data/DataContext.jsx`.
Dates are `YYYY-MM-DD` strings (never `new Date(str)` for display). Money formatting in `src/lib/money.js`.
Chart colors and meters follow the CSS tokens in `src/styles.css` (light and dark mode).
On Windows, edit files with the editor tools rather than PowerShell `Get-Content`/`Set-Content`,
which mangle UTF-8 characters.
