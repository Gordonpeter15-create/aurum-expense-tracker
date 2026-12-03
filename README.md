# Aurum — Private Client Ledger

A luxury expense tracker web app for VIP users, built with plain **HTML, CSS and JavaScript**.

**Live app:** https://gordonpeter15-create.github.io/aurum-expense-tracker/

## Features

- **Demo mode first.** Anyone can open the app and try it straight away; nothing is saved. When they save their first entry they are asked to sign in or register, and the entry is kept in their new account.
- **Private profiles with sign-in.** Each person gets their own ledger, protected by a password (stored only as a salted SHA-256 hash).
- **Personalised.** Title and name greeting, profile photo / monogram / emblem, six signature colours with an Ivory (light, the default) or Midnight (dark) appearance, changed any time from the settings (gear) button, personal motto, custom categories, currency (FCFA, USD, EUR, GBP) and monthly budget.
- **Receipt scanning.** Take a photo or upload a receipt and the shop, total, date, payment method and category are filled in automatically (OCR with [Tesseract.js](https://tesseract.projectnaptha.com/), run on the device). The receipt image is kept with the entry.
- **Dashboard.** Black-card balance, six-month cash-flow chart, spending by category, budget progress and daily average.
- **Ledger.** Search, filter by month or category, personal notes, and CSV statement export.

## How it works

Everything runs in the browser, with no server or database. Profiles, entries and receipt images are saved in the browser's local storage, so:

- each tester's data stays private on their own device;
- an account created on one device or browser does not appear on another.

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
| `script.js` | Profiles, sign-in, ledger, charts, receipt scanning and export |

---
Group 2 project: Expense Tracker web application.
