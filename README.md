# University King & Queen Voting Management System

A modular monolith for managing university King & Queen elections. This repository
contains the project foundation, authentication, contestant management,
voting-session management, and Round 1 voting.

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

Round 1 adds a session-major snapshot, separate voter participation records,
and ballot rows without voter IDs. Migration `server/drizzle/0004_salty_green_goblin.sql`
backfills currently RUNNING Round 1 sessions from active majors at migration
time. Review generated migrations before applying them; this task did not apply
the migration or connect to PostgreSQL. The migration stops if a running Round 1
session exists but there are no active majors to snapshot.

Before applying this migration, quiesce old application instances that can start
Round 1 sessions without creating the required-major snapshot. The migration
locks voting sessions and majors while it checks and backfills existing scopes.

Ballot rows and session-major snapshots reject UPDATE and DELETE through database
triggers. Participation uniqueness prevents a student from completing a major
twice in one session, while the ballot and participation inserts share a single
transaction in the application repository. There is no database-level foreign
key pairing a participation row to its ballot; this pairing relies on that
single transactional application write path. The runtime role is configured
through `DATABASE_URL`, and the repository does not define a separate restricted
role or grants, so no database function privilege boundary is assumed.

The official ballot acceptance time is captured once from PostgreSQL after the
required locks and validations, and must be at or before the session deadline.
That exact timestamp is stored in participation and ballot records and returned
after the transaction commits. PostgreSQL cannot guarantee that physical commit
completion occurs before a wall-clock deadline; the recorded time is the
authoritative acceptance decision time. Voter identity is not stored on ballot
rows, but this is not
cryptographic anonymity: session/major scope, submission timestamps, database
logs, backups, and operational access can allow records to be correlated.

Phase 9 tie-break repository and migration tests are mock/static checks. They do
not prove PostgreSQL trigger timing, lock conflicts, concurrent transaction
serialization, or rollback semantics. Validate those behaviors with integration
tests against a disposable PostgreSQL instance before describing them as
database-verified. No PostgreSQL integration test has been run for Phase 9.
The tie-break management UI also has no browser-level test.

## Authentication

Student registration, login, session refresh/logout, current-user authentication,
and the role middleware are documented in [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md).

## Scope

Round 1 voting is implemented. Round 2, tie-break voting, results publication,
and deployment configuration are not included.
