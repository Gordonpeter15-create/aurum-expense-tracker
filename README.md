# Aurum — Private Client Ledger

A luxury expense tracker web app for VIP users, built with plain **HTML, CSS and JavaScript**.

**Live app:** https://gordonpeter15-create.github.io/aurum-expense-tracker/

## Features

- **Demo mode first.** Anyone can open the app and try it straight away; nothing is saved. When they save their first entry they are asked to sign in or register, and the entry is kept in their new account.
- **Online accounts that work on any phone.** Sign in with email and password and the same ledger, settings and receipts appear on every device. Each person can only ever see their own data.
- **Bring old entries along.** Entries kept on a phone by the earlier, device-only version can be moved into an online account in one step.
- **Personalised.** Title and name greeting, profile photo / monogram / emblem, six signature colours with an Ivory (light, the default) or Midnight (dark) appearance, changed any time from the settings (gear) button, personal motto, custom categories, currency (FCFA, USD, EUR, GBP) and monthly budget.
- **Receipt scanning.** Take a photo or upload a receipt and the shop, total, date, payment method and category are filled in automatically (OCR with [Tesseract.js](https://tesseract.projectnaptha.com/), run on the device). The receipt image is kept with the entry.
- **Dashboard.** Black-card balance, six-month cash-flow chart, spending by category, budget progress and daily average.
- **Ledger.** Search, filter by month or category, personal notes, and CSV statement export.

## How it works

The app is plain HTML, CSS and JavaScript, hosted on GitHub Pages. Accounts and data are stored in [Supabase](https://supabase.com) (sign-in, a Postgres database and private file storage):

- **Sign-in:** email and password, handled by Supabase Auth. Passwords never reach the app's own tables.
- **Data:** each entry is a row in the `transactions` table and each person's look and settings a row in `profiles`. Row level security means a signed-in person can read and change only their own rows.
- **Receipts:** saved as images in a private `receipts` bucket, in a folder per account, and shown through short-lived links.
- **Deleting an account** removes the sign-in, the profile, every entry and every receipt.

### Setting up your own copy

1. Create a free project at supabase.com.
2. In the dashboard, open **SQL Editor → New query**, paste the whole of `supabase/schema.sql` and click **Run**.
3. In **Project Settings → API**, copy the project URL and the publishable key into `config.js`. Never put the secret or service_role key there.
4. In **Authentication → URL Configuration**, set the Site URL to where the app is hosted.

Without `config.js` filled in, the app still runs in demo mode.

## Run it locally

Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

then visit http://localhost:8000.

## Files

| File | Purpose |
|------|---------|
| `index.html` | Page structure: sign-in, dashboard, settings and receipt viewer |
| `style.css` | The luxury visual design and phone layout |
| `script.js` | Accounts, sign-in, ledger, charts, receipt scanning and export |
| `config.js` | The Supabase project address and publishable key |
| `supabase/schema.sql` | Database tables, privacy rules and receipt storage, run once in Supabase |

---
Group 2 project: Expense Tracker web application.
