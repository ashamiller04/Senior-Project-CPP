# Setup

From a fresh clone to a working demo with real accounts, saved progress, instructor levels, and the leaderboard. If you have done this before, the [checklist](#checklist) is all you need.

## Requirements

- Node.js 24.6 or later
- A Supabase account (the free plan is enough)
- Docker is **not** required

## Checklist

Run from the repository root unless noted. Replace `<ref>` with your project ref, the ID in `https://<ref>.supabase.co`.

```sh
# 1. Install
npm ci
npm --prefix backend ci

# 2. Link the Supabase CLI (asks for the database password)
cd backend
npx supabase login
npx supabase link --project-ref <ref>

# 3. Create tables and load the games
npm run db:push

# 4. Deploy the API
npx supabase secrets set ALLOWED_ORIGINS=http://127.0.0.1:4173,http://localhost:4173
npm run deploy:api
cd ..

# 5. Point the frontend at the project
cp .env.example .env.local        # PowerShell: Copy-Item .env.example .env.local
#    then set SUPABASE_URL and SUPABASE_ANON_KEY in .env.local

# 6. Run
npm run dev
```

Then, in the Supabase dashboard:

7. **Authentication → Sign In / Providers → User Signups:** turn off **Confirm email** and save.
8. **Authentication → URL Configuration:** set **Site URL** to `http://127.0.0.1:4173` and add `http://127.0.0.1:4173/**` and `http://localhost:4173/**` to **Redirect URLs**.
9. Sign up in the app, then make that account an instructor ([below](#make-an-instructor)).

Open http://127.0.0.1:4173. The terminal should print `Sign-in: Supabase Auth at https://<ref>.supabase.co`.

## Step details

### Create the project

In the dashboard choose **New project** and **save the database password**; `supabase link` asks for it. Copy the **publishable** key (`sb_publishable_…`) or the legacy **anon** key from **Project Settings → API Keys**. Both are public and are what goes in `SUPABASE_ANON_KEY`.

Never use the `service_role` or secret key in the frontend. The API receives its server keys from Supabase automatically.

### Database (`npm run db:push`)

Runs `supabase db push --linked --include-seed`: every migration in `backend/supabase/migrations/`, then the seeds listed in `backend/supabase/config.toml` (the 15 Memory Mapper lessons, the treasure exercises, and the five leak exercises). It is safe to run again; run it after pulling new migrations. Add `--dry-run` to preview.

The CLI runs each seed file only once. When a seed file changes later (for example, new exercises), `db push` only records the new version and prints `Updating seed hash`. Run the changed file yourself; every seed is safe to re-run:

```sh
npx supabase db query --linked -f supabase/seed-memory-leaks.sql
```

### API (`npm run deploy:api`)

Runs `supabase functions deploy game-api --no-verify-jwt --use-api`. `--no-verify-jwt` is intentional: the function also serves public catalog routes and verifies user tokens itself. `--use-api` builds on Supabase's servers, so Docker is not needed. Redeploy after any change under `backend/supabase/functions/`.

`ALLOWED_ORIGINS` lists the exact origins (scheme, host, port) allowed to call the API. If you host the frontend elsewhere, add that origin and redeploy.

Check it:

```sh
curl https://<ref>.supabase.co/functions/v1/game-api/health
```

### Make an instructor

Sign up in the app first, then run this in the dashboard's **SQL Editor** with that email ([`make-instructor.sql`](../backend/supabase/snippets/make-instructor.sql)):

```sql
update public.profiles
set role = 'instructor'
where id = (select id from auth.users where lower(email) = lower('you@ufl.edu'));
```

It should say one row was updated. Sign out and back in; **Create a level** appears on the home page. Nobody can make themselves an instructor from the app.

### Test accounts without email

Supabase's built-in email sends only a few messages per hour. To add demo students without sending any, use **Authentication → Users → Add user → Create new user** and tick **Auto Confirm User**. For real password-reset emails, configure custom SMTP under **Authentication → Emails → SMTP Settings**.

## Smoke test

- [ ] Sign up as a student. The home page shows your name and no **Create a level**.
- [ ] Play a Memory Mapper move. The badge shows **Saving…**, then **Saved**.
- [ ] Finish an exercise, sign out and back in. The home card still counts it.
- [ ] In Memory Leak Fix-It, fix the first exercise and choose **Check fix**. It passes and saves.
- [ ] As the instructor, create and publish a level. After a reload, the student sees it.
- [ ] Open **Leaderboard** as the student. You are listed; the instructor is not.
- [ ] **Continue as guest** works and shows **Offline**.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Badge shows **Not saved**, or a CORS error in the console | Add the page's origin to `ALLOWED_ORIGINS` and redeploy. `127.0.0.1` and `localhost` are different origins. |
| "The leaderboard could not load." | The API or database is out of date: run `npm run db:push` and `npm run deploy:api`. |
| "Too many emails were sent." | Turn off **Confirm email** (step 7) and create test users from the dashboard. |
| Sign-up says to check your email | **Confirm email** is still on. |
| Instructor sees no **Create a level** | Sign out and in again. Check that the SQL updated 1 row, in the same project that `npm run dev` prints. If `/me` fails in the browser's Network tab, the account is shown as a student: fix `ALLOWED_ORIGINS` or redeploy the API. |
| New built-in exercises are missing after `db push` | The seed file changed; run it with `npx supabase db query --linked -f` ([details](#database-npm-run-db-push)). |
| Terminal says `Sign-in: preview` | `.env.local` is missing or empty. Restart `npm run dev` after editing it. |
| Requests fail after a week of no use | Free projects pause when idle. Restore the project from the dashboard. |
| `esbuild` not found when running `npm run dev` | Run `npm ci` again; close other running dev servers first on Windows. |

## Hosting the frontend (optional)

`npm run build` writes a static site to `dist/` that any static host can serve. Add the site's origin to `ALLOWED_ORIGINS` (then redeploy the API) and to **Redirect URLs**, and make it the **Site URL**.

## Local development without Supabase

`npm --prefix backend run dev:local` starts the real API over an in-memory database on port 54329, with fixed demo tokens instead of Supabase Auth. Uncomment the `MEMORY_MAPPER_*` lines in `.env.local` (see `.env.example`) and leave `SUPABASE_URL` empty. A full local Supabase stack with Docker is described in [backend/README.md](../backend/README.md).
