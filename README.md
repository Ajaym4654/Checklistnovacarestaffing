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


## Deploy on Render
1. Create a Neon project and copy the PostgreSQL connection string with SSL enabled.
2. In Render choose **New + → Blueprint**, connect this repository, and select `render.yaml`.
3. Enter `DATABASE_URL` and a strong `SUPERADMIN_PASSWORD` when prompted. Render generates `SESSION_SECRET` automatically.
4. Deploy and wait for `/api/health` to report `ok: true` and `database: neon-postgresql`.
5. Sign in with `SUPERADMIN_USERNAME` and the password supplied during setup.

The app creates its tables and initial protected Super Admin at startup. Never commit `.env` or credentials.

## Role rules
- Protected Super Admin: create Admin/Recruiter accounts; reset/delete those accounts; delete checklist submissions.
- Admin: create, reset and delete Recruiter accounts; review submissions and edit skills.
- Recruiter: fill checklists; no submissions/admin access.
- Public visitors: submit a checklist without an account and access the on-screen PDF review/download flow.
