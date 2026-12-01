# Current architecture

## Application

- Next.js App Router uses `src/app/page.tsx` for the protected dashboard, `src/app/login/page.tsx` for email/password sign-in and sign-up, and `src/app/auth/callback/route.ts` for email confirmation.
- `src/components/today-dashboard.tsx` loads the user's habits and logs for active habits on the browser's local calendar date. It creates and edits habits, archives them after confirmation, and offers an archived-habits view for restoration. Archive and restore update the `archived` flag; database triggers atomically record state transitions. The dashboard reloads active habits and today's logs after archive or restore. Completion changes appear immediately and are reverted if the upsert fails; marking a habit incomplete stores `completed = false` rather than deleting the log. The habit-list, habit-item, and daily-progress components render the dashboard.
- `src/components/progress-view.tsx` loads all owned habits, archive events and completed logs in pages for analytics on active and archived habits. Pure functions in `src/lib/analytics.ts` calculate today's overall status, overall daily streaks, and 7-day and 30-day rates for either all habits or an individual habit. The default all-habits scope uses overall daily status for its rates and navigable monthly calendar; selecting a habit switches those views to that habit and shows its completion history, while streaks remain explicitly labeled as overall. An overall day is complete only when every eligible habit is complete; dates before creation and dates archived are ineligible, and days with no eligible habits break a streak. An incomplete today does not break an existing streak. Dates and timestamps use the browser's local calendar, and the last archive state on a date determines that date's eligibility. Rates exclude days with unknown outcomes; streaks are labeled as lower bounds when unknown history may affect them. Returning to Today reloads its habits and logs.
- Browser and server Supabase clients live in `src/lib/supabase/`. The browser client manages session cookies; the server client uses Next.js cookies. `src/proxy.ts` refreshes sessions, propagates updated cookies, and redirects unauthenticated dashboard requests; the dashboard also checks verified claims.
- The confirmation callback exchanges the authentication code for a session and writes its cookies to the redirect response. Sign-out uses Supabase's default global scope, which can revoke the user's other sessions.

## Database and access

The manually applied migration [`001_init.sql`](../supabase/migrations/001_init.sql) defines two public tables:

- `habits`: UUID `id`, `user_id` referencing `auth.users`, `name`, `color`, `created_at`, and `archived`. Deleting a user cascades to their habits.
- `habit_logs`: UUID `id`, `habit_id` referencing a habit, `date`, `completed`, and `created_at`. The `(habit_id, date)` pair is unique; deleting a habit cascades to its logs.

Both tables have row-level security enabled. Authenticated users can select, insert, update, and delete only their own habits and logs belonging to those habits; ownership is checked on writes as well as reads. The migration indexes `habits.user_id` and `habit_logs.date`; the unique constraint indexes `habit_id` first.

[`002_habit_archive_events.sql`](../supabase/migrations/002_habit_archive_events.sql) adds an RLS-protected `habit_archive_events` table. Authenticated users can read events only for their own habits; a trigger records inserts and archive-state changes atomically, and clients cannot write events directly. The migration records a baseline of existing habits' current states; earlier archive periods cannot be reconstructed and are treated as unknown. Apply this migration before using analytics. Migrations are reviewed and run manually in Supabase; the app does not apply them.

## Configuration and hosts

The clients use `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` from `.env.local`. Setup and confirmation redirect settings are described in the [README](../README.md#getting-started).

`localhost` and a LAN IP use separate host-specific browser cookies. In development, `next.config.ts` allows the machine's current non-internal IPv4 addresses as dev origins; restart the server if an address changes. LAN HTTP does not encrypt passwords or session cookies, so use a trusted network.
