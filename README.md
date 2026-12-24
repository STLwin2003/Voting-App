# University King & Queen Voting Management System

A modular monolith for managing university King & Queen elections using **React + TypeScript + Vite** on the frontend and **Express 5 + TypeScript + Mongoose + MongoDB** on the backend.

## Structure

```text
project-root/
├── client/            # React + TypeScript + Vite frontend
│   └── src/
│       ├── app/       # App shell and route definitions
│       ├── components/
│       ├── pages/
│       ├── lib/       # Shared utilities / configuration
│       ├── services/  # API service layer
│       ├── types/
│       └── main.tsx
├── server/            # Express 5 + TypeScript + Mongoose MVC backend
│   └── src/
│       ├── config/    # Environment validation (Zod) and MongoDB connection
│       ├── models/    # Mongoose schemas & models
│       ├── controllers/# Request handlers per domain
│       ├── routes/    # Express route definitions
│       ├── services/  # Business rules, mailer, analytics, election helpers
│       ├── middleware/# Auth/permission, error, and 404 handlers
│       ├── scripts/   # One-time SUPER_ADMIN bootstrap script
│       ├── utils/     # Password hashing, CSV/PDF helpers, token TTL, HTTP errors
│       ├── app.ts     # Express app configuration
│       └── server.ts  # HTTP server + graceful MongoDB shutdown
└── README.md
```

The client and server are separate npm packages with their own lockfiles. Run package commands from the corresponding directory (or with `--prefix`).

## Prerequisites

- Node.js >= 22.9 (uses Node's `--env-file-if-exists` option)
- npm >= 10
- MongoDB Atlas URI (recommended for multi-document transactions) or local MongoDB instance

## Getting Started

```bash
cd client
npm install
npm run dev
```

In a second terminal:

```bash
cd server
npm install
# Copy .env.example to .env and configure MONGODB_URI and JWT_ACCESS_SECRET
npm run dev
```

The client runs on <http://localhost:5173> and the API on <http://localhost:4000> by default.

## Environment Variables

Copy `server/.env.example` to `server/.env` (git-ignored) and configure:

- `MONGODB_URI` — MongoDB connection string (`mongodb://` or `mongodb+srv://`)
- `MONGODB_DB_NAME` — Database name (default: `university_voting`)
- `JWT_ACCESS_SECRET` — Random secret of at least 32 characters
- Optional `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` — Enables real Nodemailer OTP email verification and password reset (when unset, OTP endpoints return HTTP `503` instead of faking codes)
- Temporary `BOOTSTRAP_SUPER_ADMIN_*` variables — Used once with `npm run bootstrap:super-admin` to create the initial `SUPER_ADMIN` account, then disabled/removed

Client configuration uses `client/.env.example` (`VITE_API_BASE_URL`).

## Database & Privacy Architecture

- **Database:** MongoDB via Mongoose (`server/src/models/`).
- **Unified Election Flow:** `WHOLE` vs `BY_MAJOR` modes with atomic mutual exclusion enforced via `ElectionControlModel`.
- **Anonymous Ballots:** `BallotModel` stores no `voterId`, `email`, or timestamps; `ParticipationModel` enforces one submission per voter (and optionally per normalized email) per session via unique indexes.
- **Health Check:** `GET /api/v1/health` reports MongoDB connectivity (`database: "mongodb"`).

## Scripts

### Server (`server/`)
- `npm run dev` — Run Express API with watch mode
- `npm run build` — Compile TypeScript to `dist/`
- `npm run start` — Start compiled server
- `npm run typecheck` — TypeScript check
- `npm run lint` — ESLint
- `npm run test` — Vitest unit tests
- `npm run bootstrap:super-admin` — One-time `SUPER_ADMIN` creation in MongoDB

### Client (`client/`)
- `npm run dev` — Start Vite dev server
- `npm run build` — TypeScript check + production build
- `npm run typecheck` — TypeScript check
- `npm run lint` — ESLint
