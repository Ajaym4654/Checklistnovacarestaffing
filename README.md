# Nova Cares Skill Checklist

Standalone Skill Checklist portal extracted from the Skill Checklist module in `healthrecruit-ats`. ATS/CRM modules are intentionally excluded.

## Stack
- Node.js + Express API
- Neon PostgreSQL (no Supabase)
- Static Skill Checklist frontend with the existing job catalog, ratings, and PDF generation
- JWT login with Super Admin, Admin, and Recruiter roles

## Routes
- `/` — staff login
- `/checklist.html?public=1` — public checklist form (no account required)
- `/checklist.html?staff=1` — staff checklist workspace (login required)
- `/api/health` — database health check

## Setup
1. Create a Neon PostgreSQL database.
2. Copy `.env.example` to `.env` and set `DATABASE_URL`, `SESSION_SECRET`, `SUPERADMIN_USERNAME`, and `SUPERADMIN_PASSWORD`.
3. Run `npm install`, then `npm start`.
4. The server creates the required tables and seeds the first protected Super Admin on first startup.

Admin and Recruiter accounts can be provisioned by inserting a bcrypt password hash into the `users` table. Never commit real credentials or `.env`.
