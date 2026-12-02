# PPM Item Tracker (ISBA 3720 – PPM Project MVP)

A small web application for Pacific Precision Manufacturing (PPM). A shop-floor user
looks up an individually identified production item, sees its routing operations and
current status, and records the **start** and **finish** of the next operation. Every
start/finish is saved in the `ppm.operation_activity` table of the PPM PostgreSQL database.

## Architecture (client–server, layered)

```
Browser (public/index.html, app.js, styles.css)        <- Presentation layer (frontend)
   |  fetch() calls over HTTPS, JSON
   v
Vercel serverless functions (api/*.js)                  <- API layer
   |  api/_lib/tracking.js  business rules & validation   <- Business layer
   |  api/_lib/db.js        SQL with parameters ($1, $2)  <- Data access layer
   v
Supabase PostgreSQL, schema "ppm"                        <- Database layer
```

The database password exists only in the `DATABASE_URL` environment variable on the
server (Vercel). It is never in the code, never in GitHub and never sent to the browser.

## API endpoints

| Method & URL | What it does | Tables |
|---|---|---|
| `GET /api/items/{id or barcode}` | Item details, routing steps with derived status, eligibility to start, history | production_item, production_order, routing, item, item_type, routing_step, operation, operation_activity, employee, inspection, inspection_defect, defect_code |
| `GET /api/employees` | Employee list for the drop-down | employee |
| `POST /api/activities/start` `{itemKey, employeeId, routingStepId}` | Validates rules, **inserts** an `operation_activity` row (status *In Progress*); first start on a *Released* order **updates** it to *In Progress* | operation_activity, production_order |
| `POST /api/activities/finish` `{activityId, employeeId}` | **Updates** the activity: `end_time`, status *Completed* | operation_activity |

## Business rules enforced (server side)

| Rule | Description | Where |
|---|---|---|
| BR-1 | Work can only be recorded for orders with status *Released* or *In Progress* | `computeProgress` |
| BR-2 | Only one operation can be in progress per item (no conflicting work) | `computeProgress` + row lock |
| BR-3 | Only the next operation in routing sequence can be started | `computeProgress`, `startOperation` |
| BR-4 | If the previous operation requires inspection, it must have a *Pass* before the item moves on | `computeProgress` |
| BR-5 | A failed inspection puts the item on hold until rework is authorized | `computeProgress` |
| BR-6 | Only *Production Worker* or *Production Supervisor* roles can start/finish operations | `startOperation` |
| BR-7 | Only the employee who started an operation, or a supervisor, can finish it | `finishOperation` |
| BR-8 | Completed records are never overwritten; a new attempt is a new row (`attempt_no`) | insert-only design + UNIQUE constraint |
| V-1 | Item ID/barcode is required, max 40 chars, letters/digits/hyphens only | browser + server |
| V-2 | An employee must be selected | browser + server |

## Setup

### 1. Database (Supabase)
1. Supabase → **SQL Editor** → paste `db/seed_test_data.sql` → **Run** (adds test employees,
   production items, and some history). Safe to run again.
2. Optional for demos: `db/reset_demo_data.sql` then the seed again restores the starting data.
3. `db/verify_queries.sql` contains the queries to show saved records in DBeaver.

### 2. Get the connection string
Supabase project → **Connect** (top of the dashboard) → **Transaction pooler** → copy the URI.
It looks like `postgresql://postgres.abcd1234:[YOUR-PASSWORD]@aws-0-us-west-1.pooler.supabase.com:6543/postgres`.
Replace `[YOUR-PASSWORD]` with your database password. Use the **pooler** (port 6543) – the
direct connection does not work from Vercel.

### 3. GitHub
Create a repository and upload all files from this folder (do **not** upload `node_modules`
or any `.env.local` file; `.gitignore` already excludes them).

### 4. Vercel
1. vercel.com → **Add New… → Project** → import the GitHub repository.
2. Framework Preset: **Other**. Leave build settings empty (`vercel.json` sets the output folder to `public`).
3. **Environment Variables**: name `DATABASE_URL`, value = the connection string from step 2.
4. **Deploy**. Open the URL and look up `PI3-201-01`.
   If you change `DATABASE_URL` later, use **Deployments → … → Redeploy**.

### Run locally (optional)
```
npm install
copy .env.example to .env.local and put your connection string in it
npm run dev          # http://localhost:3000
```

## Test data scenarios (after running the seed)

| Barcode | Situation | Expected behaviour |
|---|---|---|
| PI3-201-01 | Ops 10 and 20 done | **Start** operation 30 allowed |
| PI3-201-02 | Op 10 in progress (James Chen) | Start blocked (BR-2); **Finish** offered |
| PI3-201-03 | Nothing started | Start operation 10 |
| PI3-202-01 | Op 20 done, needs inspection, none yet | Blocked: awaiting inspection (BR-4) |
| PI3-202-02 | Op 20 passed inspection | Start operation 30 |
| PI3-203-01 | Op 10 failed inspection | Blocked: rework needed (BR-5) |
| PI3-204-01 | Order PO3-204 is *Planned* | Blocked: order not released (BR-1) |
| PI3-205-01 | Order PO3-205 is *Released*, nothing started | Start op 10 → order becomes *In Progress* |
| XYZ-999 | Does not exist | "No production item found" (404), nothing saved |
| Daniel Kim (E201) | Quality Inspector | Start refused (BR-6) |
