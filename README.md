# Finance Tracker

A free, private personal finance tracker: import bank statements, categorize spending automatically,
compare against a monthly budget, and track net worth over time. Each person signs up with their own
email and password and sees only their own data.

**Use it:** https://nolanmueller50-personal.github.io/finance-tracker/

## Features

- **Import any bank's statement:** CSV, Excel (.xlsx) or OFX/QFX/QBO. Columns are detected automatically
  and remembered per bank. Overlapping downloads are de-duplicated, and every import can be undone.
- **Automatic categories:** when you categorize a transaction, the app learns a rule for that merchant
  and fills in future imports.
- **Dashboard:** income, spending, investing and net for the month; spending vs budget per category;
  a month-by-month category grid; net worth summary.
- **Budget:** grouped monthly line items linked to categories.
- **Net worth:** dated balance updates for every account, chart over time, progress to a retirement goal.
- Works on phones.

## Development

```
npm install
cp .env.example .env   # fill in the Supabase URL and publishable key
npm run dev
```

`npm test` runs the unit tests, `npm run lint` checks the code, `npm run build` makes the production build.
Pushing to `main` tests and deploys to GitHub Pages automatically.

### Database setup

Run `supabase/schema.sql` once in Supabase → SQL Editor. It creates the tables and the Row Level
Security policies that keep each user's data private.

## Privacy

Bank exports (`.csv`, `.xlsx`) and the `data/` folder are excluded by `.gitignore` and never uploaded.
The app only uses Supabase's public key; the database enforces that people can only access their own rows.
