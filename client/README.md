# Synchron Timetable App

A modern, responsive timetable application built with React, Vite, and Tailwind CSS.

## Features

- **Daily Timetable**: Shows periods, subjects, rooms, and teachers.
- **Real-Time Status**: Highlights the current period and shows time remaining.
- **Daily Notices**: Displays school announcements and meetings.
- **Responsive Design**: Works on mobile and desktop.
- **Dark Mode**: Sleek dark UI by default.

## Getting Started

1.  Navigate to the client directory:
    ```bash
    cd client
    ```

2.  Install dependencies:
    ```bash
    npm install
    ```

3.  Run the development server:
    ```bash
    npm run dev
    ```

## Sign-in and LISS

Sign-in uses a 6-digit code sent by email (`POST /api/auth/otp/send`, `POST /api/auth/otp/verify`).
After signing in, students can add a passkey in Settings and sign in with Windows Hello, Face ID or Touch ID instead.
Set `BETTER_AUTH_SECRET`, `RESEND_API_KEY` and `EMAIL_FROM` (and optional `ADMIN_EMAILS`) in
`server/.env`. Without `RESEND_API_KEY`, development prints the code to the server console.
Passkeys use the site's own address and `BETTER_AUTH_SECRET`. Set `NEXT_PUBLIC_APP_URL`, `PASSKEY_RP_ID` or `PASSKEY_ORIGINS` only when the public address or a proxy differs from the request host. In local development, open the app at `http://localhost:8099` (not `127.0.0.1`) so the browser accepts passkeys.
Sessions, codes, passkeys and passkey challenges use the configured Postgres database, or memory when no database is set.
Google sign-in from Synchron-LISS is not ported yet.
Timetables come from the LISS receiver at `POST /api/liss`
(credentials in `LISS_SCHOOL_CODE` or legacy `LISS_SCHOOL`, plus `LISS_USERNAME`, `LISS_PASSWORD` and `LISS_HASH_SALT`, set in `server/.env`).
`GET /api/timetable` returns the signed-in student's LISS timetable. Without LISS
data, the app falls back to the made-up data in `src/services/mockData.js` and
empty timetable days.

## Architecture

- **React**: UI Component library.
- **Tailwind CSS**: Utility-first styling.
- **Vite**: Build tool and dev server.
- **Lucide React**: Icon set.
