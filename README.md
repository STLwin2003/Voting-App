# University King & Queen Voting Management System

A modular monolith for managing university King & Queen elections. This repository
currently contains **Phase 1: project foundation & initial setup** only.

## Structure

```text
project-root/
├── client/            # React + TypeScript + Vite frontend
│   └── src/
│       ├── app/       # App shell and route definitions
│       ├── components/
│       ├── pages/
│       ├── hooks/
│       ├── lib/       # Shared utilities / configuration
│       ├── services/  # API service layer (added in later phases)
│       ├── types/
│       └── main.tsx
├── server/            # Express + TypeScript backend
│   └── src/
│       ├── config/    # Environment validation (Zod)
│       ├── middleware/
│       ├── modules/   # Feature modules (health, ...)
│       ├── routes/    # Versioned API router (/api/v1)
│       ├── utils/
│       ├── app.ts     # App factory (importable by tests)
│       └── server.ts  # HTTP server + graceful shutdown
├── docs/
├── scripts/           # Repo tooling (concurrent dev runner)
└── package.json       # npm workspaces root
```

## Prerequisites

- Node.js >= 20 (developed on Node 24)
- npm >= 10 (developed on npm 12)

> **Note:** npm 12 blocks package install scripts by default. After
> `npm install`, if you see a warning that `esbuild`'s postinstall was blocked
> (needed by `tsx` and Vite), run `npm install-scripts approve esbuild`.

## Getting started

```bash
npm install                 # installs all workspaces

# Optional: create env files from the examples
copy server\.env.example server\.env      # Windows
copy client\.env.example client\.env.local # Windows
# (cp server/.env.example server/.env && cp client/.env.example client/.env.local on Unix)

npm run dev                 # runs client + server concurrently
```

The client runs on <http://localhost:5173> (Vite) and the API on
<http://localhost:4000> by default.

## Scripts

| Script                                      | Description                            |
| ------------------------------------------- | -------------------------------------- |
| `npm run dev`                               | Run client and server concurrently     |
| `npm run dev:client` / `npm run dev:server` | Run a single workspace                 |
| `npm run build`                             | Production build for client and server |
| `npm start`                                 | Start the built server (`server/dist`) |
| `npm run lint`                              | ESLint across the repository           |
| `npm run format`                            | Prettier format                        |
| `npm run typecheck`                         | TypeScript checks for all workspaces   |
| `npm test`                                  | Run tests (Vitest + Supertest)         |

Each workspace also exposes its own `dev`, `build`, `typecheck`, and (server) `test`
scripts.

## Environment variables

- `server/.env.example` — `NODE_ENV`, `PORT`, `CORS_ORIGINS` (comma-separated
  allowlist of frontend origins). All have safe development defaults and are
  validated with Zod at startup. `npm run dev` / `npm start` load `server/.env`
  automatically via Node's `--env-file-if-exists` (optional — the server starts
  fine without it).
- `client/.env.example` — `VITE_API_BASE_URL` (Vite convention; only `VITE_`
  prefixed variables reach the browser bundle). Vite loads `.env` /
  `.env.local` automatically.

Never commit real `.env` files; they are git-ignored.

## API

- `GET /api/v1/health` →

  ```json
  {
    "success": true,
    "message": "Voting system API is running",
    "timestamp": "2026-01-01T00:00:00.000Z"
  }
  ```

Errors share a consistent shape: `{ "success": false, "message": "..." }`.

## Scope

Phase 1 establishes the foundation only. Authentication, database, voting logic,
contestant management, and deployment configuration are intentionally **not**
included yet.
