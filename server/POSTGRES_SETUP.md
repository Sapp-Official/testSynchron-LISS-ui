# Postgres setup (admin + logs)

The server persists **admin users**, **system state (maintenance/broadcast)**, **logs**, **sign-in codes, sessions, passkeys and passkey challenges**, and **LISS data** to Postgres when `POSTGRES_URL` (or `DATABASE_URL` or a LISS-prefixed alias such as `LISS_DATABASE_URL`) is set.

## Local setup

1. Create a Postgres database and copy its connection string.
2. In `server/.env` set:
   - `BETTER_AUTH_SECRET=...` (at least 32 random characters)
   - `POSTGRES_URL=postgres://...`
   - Optional: `ADMIN_EMAILS=you@example.com`
3. Install deps:
   - `cd server`
   - `npm install`
4. Apply schema:
   - `npm run db:init`
5. Start:
   - `npm run dev`

## Vercel setup

1. Add a Postgres provider (Vercel Postgres / Neon / Supabase / etc).
2. In the **server** project’s Environment Variables, set:
   - `BETTER_AUTH_SECRET`
   - `POSTGRES_URL` (or `DATABASE_URL` or `LISS_DATABASE_URL`)
   - Optional: `ADMIN_EMAILS`, `RESEND_API_KEY`, `EMAIL_FROM`

On Vercel, the server will auto-create tables on first request (it runs the schema automatically via `server/db.js`). You can also run `npm run db:init` locally against the same URL to pre-create them.

## Notes

- If no Postgres URL is set, the server falls back to in-memory storage (useful for quick local dev), but **Vercel cold starts will wipe it**. Leave the placeholder in `server/.env.example` commented out for this mode.
- Logs are returned as the latest 100 entries from the database.
