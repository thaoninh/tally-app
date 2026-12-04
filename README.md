# Tally

A private money app for your household, on your phone and your laptop. It brings in balances, transactions and investments from your banks, cards and brokerages through Plaid, and shows spending and income by month, investments, mortgages and home values, upcoming bills, and a forecast of your net worth. Only the people you list can sign in.

## Install your own

**[Open the install page →](https://thaoninh.github.io/tally-app/)**

It walks you through each step with direct links and saves your progress, so you can stop and come back. It takes about 40 minutes of your time, plus waiting for Plaid to approve real bank connections.

You'll need free accounts at GitHub, Vercel and Plaid. Your copy has its own name, database and bank connections; nothing is shared with anyone else's Tally except the public list of credit card benefits ([thaoninh/tally-card-data](https://github.com/thaoninh/tally-card-data)).

## After installing

- **Getting started** in your app lists what's left (Plaid profile, connecting banks, your household, Face ID, notifications), with links, and keeps your progress on any device.
- **Updates** arrive by themselves every Monday: the "Update from Tally" job in your copy's GitHub repository brings in the latest version and Vercel rebuilds it. Turn it off under your repository's Actions tab.
- **Your settings** (Plaid keys, household, name and icon) are in the app under Settings and Getting started. The one value in Vercel is `TALLY_SETUP_KEY`: keep it private and don't change it, since your saved keys are encrypted with it.

## Running it on your computer

```bash
pnpm install
pnpm seed --reset
pnpm dev
```

Open http://localhost:3000 and sign in as `demo@tally.local` with password `tally-demo-1234` (made-up data).
