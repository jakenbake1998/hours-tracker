# Hours

A home-screen web app for tracking freelance hours by client and job, with paid / not paid / partly paid / never status and a client-ready export.

- `docs/` is the app (served by GitHub Pages).
- `setup.sql` creates the Supabase tables and locks them to the first account.
- `tools/check-import.js` checks a HoursTracker CSV import against its totals file.
- Add `?demo` to the URL to try it with data kept on the device only.
