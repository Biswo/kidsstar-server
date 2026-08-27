# KidsStar — Backend API

A REST API backend for **KidsStar** (ZobbyKids), a family activity tracking app that lets parents manage children, activities, schedules, and notifications across a shared family account. Two parents can share one family and see the same data.

Built with Node.js and Express on a PostgreSQL database, with JWT authentication, image uploads, and email/OTP verification.

## Tech Stack

- **Runtime:** Node.js, Express
- **Database:** PostgreSQL (49-table schema, UUID primary keys)
- **Auth:** JWT (access + refresh tokens), bcrypt password hashing
- **Image uploads:** Cloudinary
- **Email / OTP:** Resend
- **Push notifications:** Expo push tokens
- **Hosting:** Railway

## Key Features

- **Family-based accounts** — children and activities belong to a family, not a single user, so two parents share the same data.
- **JWT auth with refresh tokens** — short-lived access tokens plus rotating refresh tokens stored in the database.
- **Email verification** — OTP codes and verification links, with resend support.
- **COPPA-aware design** — parental consent gating and a full data-deletion (privacy) flow.
- **Subscriptions** — trial, Silver, and Premium plans gating certain features.
- **Parent network** — invite other parents/guardians via email, with check-in notifications.

## API Overview

| Area | Routes | Purpose |
|------|--------|---------|
| Auth | `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/verify-otp`, `/auth/me` | Registration, login, token refresh, profile |
| Family | `/family/join`, `/family/...` | Second parent joins via family code |
| Network | `/network/invite`, `/network/accept-invite` | Invite and connect parent networks |
| Subscription | `/subscription/...` | Plan and billing status |
| Privacy | `/privacy/...` | COPPA data deletion |

## Project Structure

```
server/
├── index.js          # App entry, middleware, route mounting
├── db/               # PostgreSQL connection + schema setup
├── routes/           # Route handlers (auth, family, network, etc.)
├── middleware/       # Auth middleware (JWT verification)
└── services/         # Email, notifications, helpers
```

## Running Locally

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and fill in your own values:
   ```bash
   cp .env.example .env
   ```

   Required variables:
   ```
   DATABASE_URL=            # PostgreSQL connection string
   JWT_SECRET=              # any strong random string
   CLOUDINARY_CLOUD_NAME=
   CLOUDINARY_API_KEY=
   CLOUDINARY_API_SECRET=
   RESEND_API_KEY=
   ```

3. Set up the database schema:
   ```bash
   node db/setup.js
   ```

4. Start the server:
   ```bash
   node index.js
   ```

## Notes

- No secrets are committed. All keys and connection strings come from environment variables.
- `JWT_SECRET` is required — the app throws on startup if it is missing.
- Mobile app (React Native / Expo) is maintained in a separate repository.
