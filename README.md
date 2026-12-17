# University King & Queen Voting Management System

A modular monolith for managing university King & Queen elections. This repository
currently contains the project foundation, database, and **Phase 3
authentication foundation**. Voting and election management features are not
implemented.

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
└── README.md
```

The client and server are separate npm packages with their own lockfiles. This
checkout has no root npm workspace manifest, so run package commands from the
corresponding directory.

## Prerequisites

- Node.js >= 22.9 (uses Node's `--env-file-if-exists` option)
- npm >= 10 (developed on npm 12)

> **Note:** npm 12 blocks package install scripts by default. From `server/`,
> approve the `argon2` install script so native Argon2id hashing works:
> `npm install-scripts approve argon2`. If `esbuild`'s postinstall is blocked,
> also run `npm install-scripts approve esbuild` for `tsx`/Vite tooling.

## Getting started

```bash
cd client
npm install
npm run dev
```

In a second terminal:

```bash
cd server
npm install
# Optional: copy .env.example to .env and configure DATABASE_URL for DB access
npm run dev
```

The client runs on <http://localhost:5173> and the API on
<http://localhost:4000> by default. Client build and lint commands run from
`client/`; server build, lint, typecheck, tests, and database commands run from
`server/`.

Each workspace also exposes its own `dev`, `build`, `typecheck`, and (server) `test`
scripts.

## Environment variables

- `server/.env.example` — `NODE_ENV`, `PORT`, `CORS_ORIGINS` (comma-separated
  allowlist), `DATABASE_URL`, and `DATABASE_POOL_MAX`. Core API settings have
  development defaults. Database settings are validated when a database
  connection or migration is requested. `npm run dev` / `npm start` load
  `server/.env` automatically.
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

## Database

The server uses Supabase PostgreSQL through Drizzle ORM. Setup, migration review,
application, and connectivity instructions are in [docs/DATABASE.md](docs/DATABASE.md).

## Authentication

Student registration, login, session refresh/logout, current-user authentication,
and the role middleware are documented in [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md).

## Scope

The current phases establish the application, database, and authentication
foundations only. Admin provisioning, contestant management, voting logic, and
deployment configuration are intentionally **not** included yet.
