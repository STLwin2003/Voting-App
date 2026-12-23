# VoteHub — React + Vite + TypeScript Voting System

A complete, modular Voting System built with **React 18**, **Vite**, **TypeScript (.tsx)**, **Tailwind CSS**, and **Lucide Icons**.

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

## Demo Credentials
- **Voter Verification:** Enter any Voter ID (e.g. `CS-2026-001`) and Name. Each Voter ID can vote once per category.
- **Admin Dashboard PIN:** `1234`

## Features Included
- **Voter Portal (`VotingPage.tsx`):** Category tabs, live candidate search, voter ID verification modal, vote confirmation modal, and duplicate-vote prevention.
- **Live Results (`ResultsPage.tsx`):** Real-time vote tallies, percentage progress bars, category leaders, and turnout KPIs.
- **Admin Dashboard (`AdminPage.tsx`):** Open/Close polls, toggle public results visibility, add/delete candidates, create new categories, export results to CSV, and reset votes.
- **API-Ready Service Layer (`src/services/votingApi.ts`):** Works immediately with `localStorage` mock data, and switches to your real REST API as soon as you set `VITE_API_BASE_URL` in `.env`.

## Connecting Your Backend API

1. Copy `.env.example` to `.env`
2. Set `VITE_API_BASE_URL=https://your-api-domain.com/api`
3. Match or adjust endpoint paths in `src/services/votingApi.ts`:
   - `GET /election/state`
   - `POST /votes`
   - `POST /candidates`
   - `DELETE /candidates/:id`
   - `POST /categories`
   - `PATCH /election/settings`
   - `POST /election/reset-votes`
