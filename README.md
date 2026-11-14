# KidsStar Backend API (ZobbyKids)

A production REST API backend for **ZobbyKids**, a family activity tracking app that lets parents share and manage their children's activities, schedules, and progress in one place.

Built and maintained solo — from database design to deployment on Railway.

---

## Problem it solves

Busy families juggle kids' activities across two parents, schools, and caregivers. ZobbyKids gives each family a shared account where both parents see the same children, activities, and notifications — with secure auth, privacy compliance (COPPA), and tiered subscription plans.

---

## Tech stack

| Layer | Technology |
|---|---|
| Runtime / Framework | Node.js, Express |
| Database | PostgreSQL (49-table schema, UUID primary keys) |
| Auth | JWT access + rotating refresh tokens, bcrypt password hashing |
| Email / OTP | Resend |
| Media | Cloudinary image uploads |
| Notifications | Expo push tokens |
| Hosting | Railway |
| Client | React Native (Expo) — separate repo |

---

## Key features

- **Family-based accounts** — two parents share the same children and activities via a family invite code
- **Secure authentication** — JWT with rotating refresh tokens stored in the database
- **Email verification** — OTP codes or links, with resend support
- **COPPA-aware design** — parental consent gating and a full data-deletion flow
- **Subscription tiers** — Trial, Silver, and Premium plans with feature gating
- **Parent networks** — invite other parents by email, with check-in notifications

---

## API overview

| Area | Endpoints |
|---|---|
| Auth | `register`, `login`, `refresh`, `logout`, `verify-otp`, `me` |
| Family | join by family code, member management (`/family/...`) |
| Network | `invite`, `accept-invite` |
| Subscription | plan and billing status |
| Privacy | COPPA data deletion |

---

## Project structure

```
db/           PostgreSQL connection and schema setup (setup.js)
middleware/   JWT auth verification
routes/       Route handlers (auth, family, network, subscription, ...)
services/     Email, notifications, helpers
index.js      App entry point, middleware, route mounting
```

---

## Engineering work highlights

- **Feature implementation** — designed and shipped auth, family sharing, subscriptions, notifications, and privacy flows end to end
- **Database design** — modeled a 49-table relational schema with a reproducible setup script
- **Bug fixing** — diagnosed and resolved production issues across auth, email delivery, and data sync
- **Refactoring** — later refactored this codebase into a new product ([CalPay](#), private), removing ~20 unused modules and reusing the core auth/email engine
- **Performance optimization** — tuned queries and reduced client asset size from ~600MB to under 80MB

---

## Getting started

```bash
npm install
cp .env.example .env        # fill in the values below
node db/setup.js            # create the schema
node index.js               # start the server
```

**Required environment variables**

```
DATABASE_URL=
JWT_SECRET=                 # server refuses to start without it
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
RESEND_API_KEY=
```

---

## Author

**Biswo Thapa** — [github.com/Biswo](https://github.com/Biswo)

Skills: JavaScript/TypeScript · Node.js · PostgreSQL · React Native · Python 3 · Java · Rust · C++ (basics) · Algorithms & data structures
