# CampusLoop

CampusLoop is a student marketplace for listing, requesting, and donating used items. The frontend is plain HTML, CSS, and JavaScript. The API supports accounts, listings, requests, notifications, support tickets, and private listing reports.

## Hosting

The app can run on Netlify with Netlify Blobs, or on Vercel with Supabase Postgres. The Vercel configuration serves the site from `frontend/` and exposes the shared API at `/api`.

### Move the existing site to Vercel and Supabase

Keep the current Netlify site available until the new host and migrated data have been checked.

1. Create a Supabase project and run [`database/supabase.sql`](./database/supabase.sql) in its SQL Editor.
2. Import this GitHub repository into Vercel. Use the repository root as the project root, no build command, and `frontend` as the output directory (already set in `vercel.json`).
3. Add these Vercel environment variables for **Production** and **Preview**:
   - `DATA_BACKEND` = `supabase`
   - `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from the Supabase project settings. The service-role key is secret and must only be configured server-side.
   - `ADMIN_REG` and `ADMIN_EMAIL` for the admin account, plus a new strong `ADMIN_PASSWORD` of your choice. The migrated admin account will be updated to this password the first time the API runs. Do not commit or share it.
4. Configure server-side email verification for students:
   - Turn on 2-Step Verification for the sender Gmail account, [create a Google App Password](https://support.google.com/accounts/answer/185833), and add `GMAIL_USER`, `GMAIL_APP_PASSWORD`, and a random `EMAIL_OTP_SECRET` of at least 32 characters to Vercel's **Production** and **Preview** environment variables.
   - `GMAIL_APP_PASSWORD` is not the normal Gmail password. Store it only in Vercel environment variables. `ADMIN_EMAIL` is the configured admin identity and reply address.
   - Never put provider keys, OTP secrets, or admin passwords in frontend code or commit them.
5. Before opening the deployed app for the first time, migrate the existing Netlify Blobs state. This prevents the app from creating a fresh database row before the import.
   - Create a Netlify personal access token and get the Netlify site ID from the existing project settings.
   - Copy `.env.example` to `.env.local`, then fill in the Netlify site ID/token and Supabase URL/service-role key. Keep `.env.local` private; it is ignored by Git.
   - With Node.js 20.6 or newer, run `npm install` and then `npm run migrate:netlify`. The script refuses to overwrite an existing Supabase state row.
6. First test OTP delivery from a Vercel Preview deployment. Gmail quotas and anti-abuse limits apply, and SMTP delivery must be confirmed from the deployment environment. Then test email signup, existing-account migration, admin login, listings, and requests. Existing students verify a college email at their next login; their existing CampusLoop password and marketplace data are preserved.
7. Keep the Netlify site as a rollback option until the Vercel site is confirmed working.

Do not put `SUPABASE_SERVICE_ROLE_KEY`, `NETLIFY_AUTH_TOKEN`, or `ADMIN_PASSWORD` in frontend code or commit them to Git.

## Student email verification
Student signup accepts only addresses at `student.annauniv.edu`. Students enter their registration number, name, and college email, verify a one-time code sent through Gmail SMTP, and then create a separate CampusLoop password. Codes expire after 10 minutes, can be attempted five times, and are limited to five messages per address per hour with a one-minute resend cooldown. CampusLoop never requests or checks a university password. Gmail sending quotas and anti-abuse limits apply.

Students log in with their verified college email and CampusLoop password. Existing students use the “Verify your college email” path with their current registration number and CampusLoop password, then complete email verification; their registration number remains the internal account ID. Students who forget a CampusLoop password can recover it with a code sent to their college email. For legacy accounts not yet linked to a college email, the email's username must match the registration number. The configured admin account is exempt from the student email-domain restriction and logs in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`; student email recovery does not reset admin passwords.

## Admin
The admin account is created or updated automatically from the server-side `ADMIN_REG`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` settings. Admin rights never come from anything a user can edit.

Admins can review private listing reports in the Help Center. Students can report another user's listing from its details; reports are visible only to admins, and repeat open reports for the same listing are prevented.

Explore Finds supports text search, category, listing type, price, availability, and sort filters. Owners can mark listings available or reserved; accepting a request reserves the item, and marking the handoff complete closes it.

After a seller accepts a request, the buyer and seller can privately message each other in the Messages menu to discuss the handoff and negotiate the price. The inbox shows accepted request conversations, unread message counts, and recent messages. Messages are limited to 1,000 characters; conversations are read-only after the request is marked complete.

## Updating the site later
Edit files, commit, and push to GitHub. Vercel deploys changes from the connected branch automatically.

## Custom domain and Google indexing
Register a domain, add it to the Vercel project, and configure its DNS as directed by Vercel. After the domain is verified, update the canonical URL in `frontend/index.html` and the URLs in `frontend/robots.txt` and `frontend/sitemap.xml`. Verify the domain in Google Search Console and submit the sitemap. Google controls indexing and result ranking; submitting a sitemap does not guarantee a position or indexing date.

## Known limits
No password reset. Listing photos and application data are stored in the database JSON record, which can lose concurrent updates under heavier traffic. See [`database/README.md`](./database/README.md).
