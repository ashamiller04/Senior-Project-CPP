# Supabase setup

This is the runbook from no Supabase project to a working hosted demo: real accounts, saved progress, and instructor levels. The frontend and backend are already built for it. Setup is creating the project and pointing both at it.

Nothing here has been run against a hosted project from this repository. The steps follow the repository's scripts and the pinned Supabase CLI (2.121.0, a dev dependency of `backend/`). Dashboard menu names can move; the settings themselves do not.

## What you need

- Node 24.6 or later, and npm.
- A Supabase account (the free plan is enough for a demo).
- Docker is **not** needed for the hosted setup. It is only needed for the local alternative at the end.

Run the commands from the repository root unless a step says `cd backend`. Inside `backend/`, `npx supabase` runs the pinned CLI from `backend/node_modules`, so nothing has to be installed globally.

## 1. Install dependencies

```sh
npm ci
npm --prefix backend ci
```

## 2. Create the project

1. In the Supabase dashboard, choose **New project**. Pick a name and region, and **save the database password**; the CLI asks for it.
2. Note the **project ref**: the 20-character ID in the dashboard URL (`/project/<ref>`) and in the project URL `https://<ref>.supabase.co`.
3. Under **Project Settings → API Keys**, copy the **publishable** key (`sb_publishable_…`), or the legacy **anon** key. Either works. Both are public and end up in the browser bundle.

Never put the `service_role` or secret key in the frontend or in any file in this repository. The Edge Function receives its server-side keys from Supabase automatically.

## 3. Link the CLI

```sh
cd backend
npx supabase login
npx supabase link --project-ref <ref>
```

`login` opens a browser to create an access token. `link` asks for the database password from step 2.

## 4. Create the tables and load the games

Still in `backend/`, preview and then apply:

```sh
npx supabase db push --linked --include-seed --dry-run
npm run db:push
```

`npm run db:push` runs `supabase db push --linked --include-seed`. It applies every migration in `supabase/migrations/`, then the seed files listed in `[db.seed] sql_paths` in [`backend/supabase/config.toml`](../backend/supabase/config.toml). That list is the source of truth. It currently holds `seed.sql` (Memory Mapper fixture), `seed-guided.sql` (the 15 guided lessons), `seed-treasure.sql` (the treasure-map game), and `seed-memory-leaks.sql` (the five Memory Leak Fix-It exercises). The seeds use `on conflict`, so running the command again after a change is safe. The CLI records which seed files it has applied and re-runs only changed ones.

## 5. Deploy the API

Set the browser origins the API accepts, then deploy:

```sh
npx supabase secrets set ALLOWED_ORIGINS=http://127.0.0.1:4173,http://localhost:4173
npm run deploy:api
```

`npm run deploy:api` runs `supabase functions deploy game-api --no-verify-jwt --use-api`:

- `--no-verify-jwt` is intentional. The one function serves public catalog routes as well as signed-in routes, and the signed-in routes verify each token with Supabase Auth themselves (see `backend/AGENTS.md`).
- `--use-api` bundles on Supabase's servers, so Docker is not needed.

`ALLOWED_ORIGINS` must list exact origins (scheme, host, and port, with no path and no wildcards). If you later host the frontend somewhere else, run `secrets set` again with that origin added. Supabase supplies `SUPABASE_URL` and the server keys to the function; do not set them yourself.

Check that the function answers:

```sh
curl https://<ref>.supabase.co/functions/v1/game-api/health
curl https://<ref>.supabase.co/functions/v1/game-api/games
```

The first returns `{"status":"ok","apiVersion":1}`, and the second lists the games.

## 6. Configure Auth

In the dashboard, under **Authentication**:

1. **URL Configuration**: set **Site URL** to `http://127.0.0.1:4173`. Under **Redirect URLs**, add `http://127.0.0.1:4173/**` and `http://localhost:4173/**`. Confirmation and password-reset emails return to these URLs. The app asks to return to the page root, and the hash router takes over from there.
2. **Sign In / Providers → Email**: keep Email enabled. For the presentation, **turn Confirm email off**. New accounts can then sign in immediately and no email is needed. If it stays on, sign-up shows "Check … for a link to confirm your account, then sign in."
3. Email delivery: Supabase's built-in email service is meant for testing. It is heavily rate-limited, and it delivers only to addresses on the project's team. Password-reset emails therefore reach team members only, unless you configure custom SMTP under **Authentication → Emails → SMTP Settings**. To demo password reset, use a team member's email.

## 7. Point the frontend at the project

From the repository root:

```sh
cp .env.example .env.local
```

In PowerShell, use `Copy-Item .env.example .env.local`. Then fill in the two values in `.env.local`:

```sh
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_ANON_KEY=<publishable or anon key>
```

`.env.local` is ignored by git. The build also reads these as ordinary environment variables, and variables already set in the shell take precedence over the file. The game API defaults to `${SUPABASE_URL}/functions/v1/game-api`. Set `MEMORY_MAPPER_API` only to override it.

```sh
npm run dev
```

The console should print `Sign-in: Supabase Auth at https://<ref>.supabase.co` and `Recording guided moves to …/functions/v1/game-api`. Open http://127.0.0.1:4173/. The preview notice under the login form is gone in this build.

`npm run build:portable` ignores all of this: the single-file export always uses preview sign-in and stays offline.

## 8. Make an instructor

1. In the app, create the instructor's account with **Create an account**.
2. In the dashboard's **SQL Editor**, run [`backend/supabase/snippets/make-instructor.sql`](../backend/supabase/snippets/make-instructor.sql) with that email:

   ```sql
   update public.profiles
   set role = 'instructor'
   where id = (select id from auth.users where lower(email) = lower('instructor@example.edu'));
   ```

   It should report one updated row.
3. In the app, sign out and sign in again (or reload). The role is read from the backend at sign-in, and **Create a level** then appears on the home page.

Nobody can make themselves an instructor: sign-up never sets the role, clients cannot write the column, and the API and database functions check it on every instructor call.

## 9. Smoke test

Use two browsers, or a normal window and a private window.

- [ ] **Student sign-up.** Create an account with a name. The home page shows the name, and there is no **Create a level** button.
- [ ] **Wrong password.** Sign out, then sign in with a wrong password. "Email or password is incorrect." appears.
- [ ] **Play and save.** Open Memory Mapper and make a few moves. The badge next to the step counter shows Saving…, then Saved. Finish one lesson.
- [ ] **Progress persists.** Sign out and sign in again. The home page still counts the finished lesson. Signing in from another browser shows the same count after the page loads. In the dashboard, **Table Editor → progress** shows the rows.
- [ ] **Instructor.** Promote a second account (step 8), sign in as it, choose **Create a level**, paste a short program, then save and publish.
- [ ] **Student sees it.** In the student's browser, reload. The published level appears in Memory Mapper's lesson list.
- [ ] **Leak fix.** Open Memory Leak Fix-It, add the missing `delete[]` to the first exercise, and choose **Check fix**. The badge shows Saved, and **Table Editor → progress** has a `memory-leaks-array` row.
- [ ] **Guest.** Choose **Continue as guest**. The game works and the badge shows Offline. Guest progress stays in that browser.
- [ ] **Password reset** (needs email delivery; see step 6.3). Use **Forgot password?**, open the emailed link, and set a new password in **Set a new password**. You land on the home page signed in.
- [ ] **Session restore.** Reload while signed in. You stay signed in and never see the login page.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| The badge shows **Not saved**, or the browser console shows a CORS error | The origin is missing from `ALLOWED_ORIGINS` (step 5), or the function is not deployed. `127.0.0.1` and `localhost` are different origins. |
| Instructor still sees no **Create a level** | They have not signed in again since being promoted, or the SQL updated 0 rows (check the email). |
| An email link opens the wrong site, or Auth reports an invalid redirect | Site URL or Redirect URLs (step 6.1) do not include the origin the app runs on. |
| "That email link is invalid or has expired." | The link was already used or is too old. Request a new one. |
| Sign-up says to check email | Confirm email is still on (step 6.2). |
| The console says `Sign-in: preview` | `SUPABASE_URL` is not set; check `.env.local` in the repository root. `npm run dev` builds once, so restart it after editing the file. |

## Hosting the frontend

`npm run build` writes a static site to `dist/` using the same variables. To serve it from a real domain:

1. Add the domain's origin to `ALLOWED_ORIGINS` and deploy the API again.
2. Add `https://your-domain/**` to the Redirect URLs, and make it the Site URL if it is the main address.

## Local alternative with Docker

To run the whole stack on your machine instead of hosting it (requires Docker Desktop or Podman):

```sh
cd backend
npm run supabase:start
cp .env.example .env.local
npm run db:reset
npm run dev:api
```

`db:reset` erases and rebuilds the **local** database only, applying the migrations and seeds. Keep `dev:api` running. `npx supabase status` prints the local API URL (`http://127.0.0.1:54321`) and its publishable/anon key. Put those in the root `.env.local` as `SUPABASE_URL` and `SUPABASE_ANON_KEY`, then run `npm run dev` from the root. `backend/supabase/config.toml` already allows the dev-server origins, and it turns email confirmation off. Local emails, such as password resets, are captured by the local mail viewer that `supabase status` lists, rather than being sent.

The Docker-free `npm --prefix backend run dev:local` server is different: it uses fixed demo tokens instead of Supabase Auth, and it is configured with the `MEMORY_MAPPER_*` variables shown in `.env.example`.
