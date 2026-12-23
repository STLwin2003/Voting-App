# Voting System (Full-Stack: React + Vite + TypeScript & Node.js + Express + Prisma)

## Folder Structure

- `frontend/` — React 18 + Vite + TypeScript (.tsx) + Tailwind CSS
- `backend/` — Node.js + Express + TypeScript + Prisma ORM (PostgreSQL)

## 1. Run Backend

```bash
cd backend
cp .env.example .env
# Edit .env and set your PostgreSQL DATABASE_URL
npm install
npm run prisma:generate
npm run prisma:migrate
npm run seed
npm run dev
```

Backend runs at `http://localhost:5000`.

## 2. Run Frontend

```bash
cd frontend
npm install
# To connect to backend, uncomment VITE_API_BASE_URL=http://localhost:5000/api in frontend/.env
npm run dev
```

Frontend runs at `http://localhost:5173`.
