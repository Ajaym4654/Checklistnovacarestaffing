# Nova Cares Skill Checklist

Standalone Skill Checklist portal extracted from the Skill Checklist module in `healthrecruit-ats`. ATS/CRM modules are excluded.

## Hosting and stack
- Netlify for the static frontend and serverless API functions (no Render server).
- Neon PostgreSQL for persistent data (no Supabase).
- Node.js 20, Express adapted with serverless-http, JWT staff login.

## Routes
- `/` — staff login
- `/checklist.html?public=1` — public checklist form (no account required)
- `/checklist.html?staff=1` — staff workspace (login required)
- `/api/health` — database health check

## Deploy on Netlify
1. Rotate the Neon database password if its connection string has been shared outside Neon. Never commit or paste the new secret into chat.
2. In Netlify choose **Add new site → Import an existing project**, connect this repository, and deploy the `main` branch. Netlify reads `netlify.toml`.
3. In **Site configuration → Environment variables**, add:
   - `DATABASE_URL`: the new Neon pooled PostgreSQL connection string with SSL enabled.
   - `SESSION_SECRET`: a long random secret (at least 32 random characters).
   - `SUPERADMIN_USERNAME`: your chosen protected Super Admin username.
   - `SUPERADMIN_PASSWORD`: a strong password (at least 10 characters).
   - `SUPERADMIN_EMAIL`: the email address for the protected Super Admin account.
4. Make the variables available to Functions, save, and trigger a fresh deploy.
5. Test `https://YOUR-SITE.netlify.app/api/health`. Expected response includes `ok: true` and `database: neon-postgresql`.
6. Sign in at the site root. Public checklist filling remains available without staff login.

## Local development
Run `npm install`, set the same environment variables in a local `.env` (never commit it), then run `npm run dev` with Netlify CLI installed.

## Role rules
- Protected Super Admin: create Admin/Recruiter accounts; reset/delete those accounts; delete checklist submissions.
- Admin: create, reset and delete Recruiter accounts; review submissions and edit skills.
- Recruiter: fill checklists; no submissions/admin access.
- Public visitors: submit a checklist without an account and access the PDF review/download flow.

Never commit database credentials, passwords, or `.env` files. Neon is the persistent database; do not rely on local filesystem writes.
