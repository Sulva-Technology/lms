# Sulva LMS Runbook

Operational reference for running, deploying, and debugging this application.

## 1. Environment variables

`npm run check:env` classifies these. Missing a **required** variable is a hard failure; missing an **integration** variable prints a warning naming exactly what degrades.

### Required — the app will not boot without these

| Variable | Where it comes from | Breaks if missing |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase dashboard → Project Settings → API | Everything |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase dashboard → Project Settings → API | Everything |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase dashboard → Project Settings → API | Login role resolution, invites, webhooks |
| `NEXT_PUBLIC_APP_URL` | Your deployment origin | Invite and password-reset links, email links |

### Integrations — the app runs without these, one feature degrades

| Variable | Feature | Degradation |
| --- | --- | --- |
| `DAILY_API_KEY` | Live classes | Scheduling a live class fails; rooms cannot be created |
| `LIVE_CLASS_PROVIDER_WEBHOOK_SECRET` | Live class recordings | Recording callbacks are rejected, so recordings never appear |
| `RESEND_API_KEY`, `EMAIL_FROM` | Transactional email | Notifications stay in-app only; no email is sent |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Rate limiting | Limits fall back to a per-instance in-memory counter, which enforces little on serverless |

`.env` is git-ignored and must stay that way. `.env.example` documents every name.

## 2. Applying migrations

Migrations live in `supabase/migrations/` and apply in numeric order.

```bash
npx supabase db push
```

If the CLI is not linked to the project, paste each unapplied file into the Supabase SQL editor in order.

**Migrations 020–030 ship unapplied.** They must be applied before the corresponding features work:

| Migration | What it does | Blocking for |
| --- | --- | --- |
| `020_storage_tenant_policies.sql` | Replaces blanket `authenticated` storage policies with tenant-scoped ones; creates the `lesson-video` bucket; drops the legacy `vui_*` policies | All file upload and download |
| `021_submission_file_metadata.sql` | `file_metadata` JSONB on submissions | Assignment attachments rendering with real names |
| `022_gradebook_assignment_link.sql` | `grade_items.assignment_id`, `grades.graded_by/graded_at`, unique indexes | Grading writing to the gradebook at all |
| `023_lesson_video_contract.sql` | `storage_path` and file columns on `video_assets` | Lesson video |
| `024_discussion_contracts.sql` | `answered_by` / `answered_at`, board indexes | Marking a discussion answered |
| `025_realtime_notifications.sql` | Adds `notifications` to the realtime publication | Live notification bell |
| `026_data_api_grants.sql` | Explicit `anon` / `authenticated` / `service_role` grants | Everything, on a project created after Supabase stopped auto-granting |
| `027_student_resubmission_policy.sql` | Students may update their own ungraded submission | Resubmission |
| `028_lecturer_gradebook_policies.sql` | Lecturers may manage grade items and grades for their sections | Grade items, and the gradebook mirror when grading |
| `029_discussion_and_attendance_write_paths.sql` | Discussion post/reply/resolve policies; non-partial attendance unique index | Discussions, and taking attendance |
| `030_lecturer_content_write_policies.sql` | Lecturers may write announcements, quiz questions and options | Announcements and quiz authoring |

### Proving the set applies, without Docker

`npm run db:replay` replays every migration in order, then `supabase/seed.sql`,
into a throwaway `sulva_replay` database on any plain Postgres 15+. A shim
(`supabase/shim/supabase-shim.sql`) stands in for the `auth` and `storage`
schemas and the three API roles. The shim is not a security model; it proves
the files apply, nothing more.

```bash
PGURL=postgres://postgres:postgres@localhost:5432/postgres npm run db:replay
```

On 2026-12-15 the full set `001`–`045` plus the seed replayed cleanly this way,
which is the first time `031`–`045` have been executed anywhere. The seed had
been broken since `045` dropped `profiles.university_id`; it now writes people
to `memberships` and `platform_admins`.

The legacy `vui_*` buckets are left in place because Supabase Storage blocks
direct `DELETE` on `storage.objects` from SQL. Their policies are dropped, so
RLS denies all access; remove the empty buckets from the dashboard if you want
them gone.

Verify 020 landed:

```sql
select policyname, cmd from pg_policies where schemaname = 'storage' and tablename = 'objects' order by policyname;
```

There must be no policy on `assignment-submissions` whose only condition is `auth.role() = 'authenticated'`.

## 3. Storage layout

Every object key is `{university_id}/{scope}/{owner_id}/{uuid}-{file_name}`, built by `buildStoragePath` in [lib/storage/paths.ts](../lib/storage/paths.ts). Storage RLS reads segment 1 as the tenant and segment 3 as the owner, so **this shape is load-bearing** — changing it requires changing migration 020 in the same commit.

Signed download URLs bypass RLS once issued, so `createSignedDownloadUrlAction` re-applies the ownership checks at mint time. Any new bucket needs both a policy in migration 020 and an entry in the `WRITE_MATRIX`.

## 4. Seeding a demo environment

```bash
npm run db:seed:auth
```

```bash
npm run db:seed:demo
```

The second script builds CSC101 end to end — faculty, department, program, course, section, lecturer assignment, student enrollment, two published lessons, an assignment due in seven days, a published quiz, an announcement, and a discussion with an endorsed reply. It is idempotent; run it as often as you like.

Demo logins are all `VuiDemo123!`: `superadmin@example.com`, `admin@example.com`, `lecturer@example.com`, `student@example.com`.

## 5. Pre-deploy gate

```bash
npm run verify
```

Runs, in order: `check:env` → `check:links` → `check:rls` → `lint` → `typecheck` → `test` → `build`. Do not skip a stage. `check:links` must be re-run after any change to navigation, redirects, or route names.

### Write-path audit

`check:rls` is static — it proves every table has RLS on with at least one
policy, which is not the same as proving the app can perform the writes it
offers. Several features shipped with a read policy and an admin-only write
policy, so the UI worked while the database silently refused.

Against a seeded database (local, or a disposable staging project — it writes
real rows):

```bash
npm run check:writes
```

It signs in as the demo lecturer and student, performs one representative write
per feature through PostgREST, and asserts the negative cases too (a student
must not take attendance, write another user's folder, or reach another
university's storage). Run it after any policy or schema change.

```bash
npm audit --audit-level=high --omit=dev
```

Known and accepted: 4 high advisories in `next/node_modules/sharp` (bundled
libvips) and moderate advisories in Next's transitive `postcss`. Both live
inside Next's own dependency pins. `npm audit fix --force` proposes a breaking
framework downgrade and must not be run; re-check these after each Next upgrade.

## 6. Debugging

**Live class will not start.** Check `DAILY_API_KEY` is set in the deployed environment, then check the Daily dashboard for the room. `app/actions/live-classes.ts` surfaces the provider error verbatim.

**Recordings never appear.** The webhook is rejected without `LIVE_CLASS_PROVIDER_WEBHOOK_SECRET` matching the secret registered in Daily. Check the Daily webhook delivery log for 401s.

**Lesson video will not play.** Playback uses a signed URL minted per page render against the private `lesson-video` bucket. If it 400s, migration 020 has not been applied, so the bucket does not exist. If the player is empty, check `video_assets.storage_path` for that lesson.

**A file upload fails with a permission error.** The role is not in `WRITE_MATRIX` for that bucket, or migration 020 is unapplied. The action returns the reason verbatim.

**Emails are not arriving.** `sendEmail` swallows provider failures by design so a mail outage never fails a database write — check server logs for `[email] delivery failed`. Also check the recipient's `profiles.preferences.emailNotifications`, which suppresses mail when `false`.

**Notification bell does not update live.** Migration 025 adds `notifications` to the `supabase_realtime` publication; without it the badge only refreshes on navigation.

**Rate limiting seems ineffective.** Without Upstash credentials the limiter is per-instance. Check server logs for `[rate-limit] backend failed`.

**Stale `.next` output.** A corrupt build directory can make Next serve 500s for valid routes. `rm -rf .next && npm run build`.

## 7. Rolling back

Application code: redeploy the previous commit. The app is stateless apart from Supabase.

Migrations are not automatically reversible. `020` is destructive — it deletes the `vui_*` buckets and every object inside them. Take a storage backup before applying it in an environment with real user data.

## 8. Credential rotation

`RESEND_API_KEY`, `DAILY_API_KEY`, and the Upstash token are all rotated in the provider dashboard, then updated in the deployment's environment settings. No code change is required.

To rotate Supabase keys, use Project Settings → API → "Reset". Everything reads them from the environment; no key is committed.

**Outstanding:** a service-role key was committed in `e207552`. Rotating it in
the dashboard is the only fix: rewriting history does not help, because clones
and forks already hold it. After rotating, update `SUPABASE_SERVICE_ROLE_KEY`
in every environment and confirm the old key returns 401:

```bash
curl -s -o /dev/null -w "%{http_code}\n" "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/universities?select=id" \
  -H "apikey: <old key>" -H "Authorization: Bearer <old key>"
```

## 9. Wildcard school subdomains

Each school is served at `<subdomain>.<NEXT_PUBLIC_ROOT_DOMAIN>`. The subdomain is
the tenant routing key (`universities.subdomain`), resolved from the `Host` header
in middleware, which then injects `x-university-id` / `x-university-subdomain` for
the rest of the request.

1. In Vercel → Project → Domains, add both the apex domain and `*.<root domain>`.
2. At the DNS provider, add the records Vercel shows: an A/ALIAS record for the
   apex and a `CNAME *` record pointing at `cname.vercel-dns.com`.
3. Set `NEXT_PUBLIC_ROOT_DOMAIN` (this deployment uses `lms.sulvatech.com`) in Vercel for all
   environments. Vercel issues the wildcard TLS certificate automatically.
4. In Supabase → Authentication → URL Configuration, add `https://*.<root domain>/**`
   to the redirect allow list. Invite and password-reset links land on the school's
   own host and are rejected without this entry.
5. Locally, leave `NEXT_PUBLIC_ROOT_DOMAIN=localhost:3000`; browsers resolve
   `anything.localhost` without a hosts-file entry.

Creating a school is a super-admin-only action at `/superadmin/universities` on the
root domain. It inserts the tenant and emails an invite to the school's first admin,
whose link lands on that school's own subdomain. If the invite fails to send, the
school row is rolled back so no tenant is left without an administrator.

School hosts never serve `/superadmin`, and a session belonging to another school is
signed out on arrival. Setting a school's status to `suspended` or `archived` takes
its subdomain offline within the 60-second tenant cache TTL.

Reserved subdomains that can never be assigned: `www, app, api, admin, superadmin,
mail, smtp, ftp, static, assets, cdn, docs, blog, status, support, dashboard, login,
auth, dev, staging, test, demo, vercel`.

## Training tenants

A tenant is created as either a school or an organisation running internal
training. `universities.mode` records which, and it defaults to `academic`, so
every tenant that existed before this option behaves exactly as it did.

The difference is structural, not cosmetic. `courses.department_id` and
`course_sections.semester_id` are nullable, so a training tenant owns courses
directly and schedules cohorts by their own `starts_on` / `ends_on` dates. No
faculty, department, academic session or term is created for one — earlier
builds fabricated all four and renamed them in the UI, which made every report
read as though a law firm had a Faculty of Training.

A section must still be schedulable: it carries either a semester or a start
date. Both modes are held to that by a CHECK constraint, and the same rule is
mirrored in `courseSectionSchema` so a mistake is refused with a sentence
rather than a constraint violation.

Wording follows the mode unless someone overrides it in Admin → Settings. A
training tenant reads trainer, trainee, programme and cohort; a school reads
lecturer, student, course and semester. Only navigation and role badges follow
the vocabulary today — individual page headings still read academically.

### Running required training

1. Create the course, then a cohort with its start date.
2. Assign it at **Admin → Compliance**, to one person or to a whole team.
   Assigning also enrols them, so the training opens as soon as they sign in.
   Leaving the deadline empty is allowed; that training never counts as overdue.
3. Learners see their deadlines at **My Training**, and are notified when
   something is assigned.
4. Set `courses.valid_for_months` for anything that must be repeated. A
   certificate issued against it expires that many months later, and the
   verification page reads *expired* rather than *valid*.
5. **Admin → Compliance** shows the compliance rate, who is overdue, what falls
   due within a fortnight, and which certificates lapse within thirty days.
   Renewing is assigning the training again.

Withdrawing an assignment leaves the row in place and stops it counting against
anyone; there is no way to delete one, the same rule certificates follow.

Issuing a certificate closes any open assignment for that learner and cohort, so
compliance stops chasing someone who has already finished.

Nothing renews automatically. Expiring certificates surface in the compliance
view and a person assigns the training again.

## Schema drift audit

The migrations describe what the database should contain. Nothing stopped
someone adding to it directly, and twice that happened on `profiles` — once
with a policy that read `profiles` from inside a policy on `profiles`, which
took down every page that lists people with `42P17`.

```bash
npm run check:drift
```

Needs `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, and migration
`042` applied. It reads schema metadata only — names and definitions of
policies, indexes and constraints, never a row of application data — through a
function whose EXECUTE is granted to the service role alone.

It reports three things and exits non-zero on any of them:

- **Policies that read the table they guard.** The `42P17` shape, caught
  wherever it appears rather than only where a migration introduced it.
- **In the database, declared by no migration.** Something was added by hand.
  Either write the migration that declares it, or drop it.
- **Declared by a migration, missing from the database.** Usually a migration
  that has not been applied. Worth checking against
  `supabase_migrations.schema_migrations`, since `supabase db push` skips
  versions already recorded there even when the objects are absent.

Constraints Postgres names itself from inline `CREATE TABLE` clauses are
ignored, since no migration ever names them. Anything named deliberately is
compared.

This is not part of `npm run verify`, which must run without a database.


## Google and Microsoft sign-in

1. Supabase → Authentication → Providers: enable **Google** (OAuth client from
   Google Cloud Console) and/or **Azure** (an app registration in Microsoft
   Entra, "Accounts in any organizational directory and personal Microsoft
   accounts"). Both providers' redirect URI is
   `https://<project>.supabase.co/auth/v1/callback`.
2. Supabase → Authentication → URL Configuration: add
   `https://*.<root domain>/auth/callback` and `https://<root domain>/auth/callback`
   to the redirect allow-list.
3. Set `NEXT_PUBLIC_OAUTH_PROVIDERS=google,azure` (either name alone is fine).

Both providers end at `/auth/continue`, which applies the exact rules password
login uses (`lib/auth/post-sign-in.ts`): a member goes to their role's home, an
invitee finishes onboarding, a new account on a school host joins a class by
code, and a new account on the platform host starts a free classroom.

## Due-date reminders

`vercel.json` schedules `GET /api/cron/reminders` daily at 06:00 UTC (07:00 in
Lagos). Each run reminds every enrolled student who has not handed in an
assignment or quiz due in the next 24 hours, in-app and by email when Resend is
configured. With a daily run and a 24-hour window, every deadline gets exactly
one reminder between 0 and 24 hours before it is due.

1. Set `CRON_SECRET` in Vercel (Production) to 16+ random characters:
   `openssl rand -hex 32`. Vercel Cron sends it as `Authorization: Bearer …`.
   Without it the route answers 503 and sends nothing.
2. Apply migration `051_work_reminders.sql`. The `work_reminders` ledger is
   what stops a student hearing the same reminder twice.
3. Check it by hand:

   ```bash
   curl -s -H "Authorization: Bearer $CRON_SECRET" https://<app>/api/cron/reminders
   # {"ok":true,"windowHours":24,"items":3,"sent":41}
   ```

   Running it again straight away reports `"sent":0`, which proves the ledger works.

Tighter reminders: on Vercel Pro, change the schedule to `0 * * * *` (hourly)
and the URL to `/api/cron/reminders?hours=3` for a "due in 3 hours" nudge.
Hobby plans allow one run a day, so keep the daily schedule there.

Lecturers also nudge by hand from **Missing work** (`/lecturer/missing`).
Each student hears from a lecturer at most once a day per piece of work, and
lecturers are rate-limited to 30 nudges every 10 minutes.

## Adaptive lesson video

Lesson videos are uploaded as MP4 to Supabase Storage, and that file always
plays. With a streaming provider configured, each upload is also sent for
transcoding into HLS, and lessons switch to the adaptive stream when it is
ready: quality follows the student's bandwidth, and "Data saver" (on by
default on 2G/3G or when the phone asks to save data) caps it at 480p.

Mux (recommended; `video_quality: basic` encoding is free):
1. Create an access token with Mux Video read/write. Set `VIDEO_PROVIDER=mux`,
   `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`.
2. Add a webhook to `https://<app>/api/webhooks/video/mux` and set
   `MUX_WEBHOOK_SECRET` to its signing secret.
3. Optional, recommended for paid courses: create a signing key and set
   `MUX_SIGNING_KEY_ID` and `MUX_SIGNING_PRIVATE_KEY`. New uploads then get
   signed playback, and stream links expire after 4 hours.

Cloudflare Stream: set `VIDEO_PROVIDER=cloudflare`, `CLOUDFLARE_ACCOUNT_ID`,
`CLOUDFLARE_STREAM_TOKEN` (Stream:Edit), register
`https://<app>/api/webhooks/video/cloudflare` with
`PUT /accounts/{id}/stream/webhook`, and set `CLOUDFLARE_STREAM_WEBHOOK_SECRET`
to the `secret` it returns.

Apply migration `052_adaptive_video.sql` first. Videos uploaded before the
provider was configured keep playing as MP4; re-upload one to stream it.
Lecturers see "Optimising for mobile data…" until the provider reports back.

## Text messages and guardian summaries

Students add a phone number under **Settings → Phone**. A 6-digit code is
texted to it, it expires after 10 minutes, and five wrong guesses cancel it.
Only verified numbers that have opted in get texts. Students choose SMS,
WhatsApp, or both. Due-date reminders and lecturer nudges then go by text as
well as in-app and email.

Choose one provider and set `MESSAGING_PROVIDER`:

- **Termii** (`termii`): set `TERMII_BASE_URL` (the base URL on your Termii
  dashboard, since each account has its own), `TERMII_API_KEY`, and
  `TERMII_SENDER_ID`, a registered sender ID. Texts go on the `dnd` channel, so
  they still reach DND-listed Nigerian lines. Set `TERMII_WHATSAPP_DEVICE` to
  allow WhatsApp.
- **Twilio** (`twilio`): set `TWILIO_ACCOUNT_SID` and either
  `TWILIO_AUTH_TOKEN`, or `TWILIO_API_KEY` with `TWILIO_API_SECRET`. Then set
  `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID`. WhatsApp needs both of these:
  - `TWILIO_WHATSAPP_FROM`;
  - an approved Content template whose only variable `{{1}}` is the message,
    set as `TWILIO_WHATSAPP_CONTENT_SID`. WhatsApp refuses business-started free
    text.

`DEFAULT_PHONE_COUNTRY` (default `NG`) decides how a local number such as
`0803 123 4567` is read.

**Guardians.** A student invites up to four parents or guardians under
**Settings → Guardians**.
- **Invite:** each one receives an email with a confirm button and gets
  nothing more until they press it. It is a button, not a link, so mail
  scanners cannot confirm on their behalf.
- **Weekly summary:** every Friday at 15:00 UTC, `GET /api/cron/guardian-digest`
  sends each active guardian a summary of the week covering missing work, work
  due in the coming week, and grades returned. It goes by email, and also by
  text if they opted in.
- **Stopping it:** each email has a one-click unsubscribe link, and the
  student can remove a guardian at any time.

1. Apply migration `053_contacts_and_guardians.sql`.
2. The digest uses the same `CRON_SECRET` as reminders. Check it by hand:

   ```bash
   curl -s -H "Authorization: Bearer $CRON_SECRET" https://<app>/api/cron/guardian-digest
   # {"ok":true,"guardians":12,"emailed":12,"texted":5}
   ```

   A second run in the same week reports `"guardians":0`. The
   `guardian_digests` ledger allows one summary per guardian per week.

`vercel.json` now holds two cron jobs, which fits the Hobby plan as long as
each one runs at most once a day.

## Teaching assistant (AI drafts)

Lecturers get three assistant features. Claude drafts and the lecturer
decides: nothing it writes is saved or shown to a student until a lecturer
edits it and presses save.

- **Draft with AI** in the quiz editor. The lecturer picks a lesson or pastes
  notes, chooses how many questions and of which types, and gets editable
  drafts. Before a draft is shown, its answer key is checked against the same
  rules as the hand-written form: exactly one right answer for multiple
  choice, accepted answers for short answers, a real True/False. Drafts that
  fail the check are dropped.
- **Draft feedback** in assignment grading. It pre-fills the feedback, picks a
  level for each rubric criterion with a one-line reason, or suggests a mark
  when there is no rubric. It flags low confidence, and work it could not
  read, such as attachments.
- **Suggest a mark** for written quiz answers in Review.

Setup:
1. Set `ANTHROPIC_API_KEY`, from the Claude Console under Settings → API keys.
   `AI_MODEL` defaults to `claude-opus-5-5`.
2. Apply migration `054_ai_usage_and_risk_alerts.sql`.

Every call is written to `ai_usage` with its school, its user, the feature and
its token counts. School admins can read their school's rows. Each school is
capped at `AI_DAILY_LIMIT_PER_SCHOOL` calls a day (default 300, reset at
midnight UTC), and each lecturer at 20 calls an hour. Charging schools for
AI use can be built on `ai_usage`.

The lecturer quiz, review and grading pages allow 120 seconds per request,
because drafting can take most of a minute. On Vercel Hobby, check that the
plan's function duration allows this.

## At-risk students

**At risk** (`/lecturer/at-risk`) scores every student in a lecturer's classes
on four signals:
- missing work;
- average marks, and whether recent marks have fallen sharply;
- days since the student last did anything in the class;
- attendance, once three or more classes have been recorded.

Each signal adds points. 5 or more points is **At risk**, 3 to 4 is **Watch**.
Every flag is shown with its plain reasons, such as "3 pieces of work missing"
or "no activity for 25 days". No AI is involved, so every flag can be
explained. Students never see these labels.

Every Monday the daily reminders job (`/api/cron/reminders`) also sends each
lecturer one in-app and email summary of students who became high risk in
their classes that week. The `risk_alerts` ledger keeps it to once per student
per week. To force a run on another day, use
`/api/cron/reminders?risk=1`; the response includes
`"risk":{"sections":…,"flagged":…,"lecturers":…}`.

## Paid classes

A lecturer can charge to join a class. On the class page, under the class
code, **Price to join** takes a currency (NGN, GHS, KES, ZAR, USD, GBP or EUR)
and an amount. **Start charging** turns it on, and **Make it free** turns it
off. Students already in the class are never charged.

A student who enters the code of a paid class sees the price and a **Pay**
button. Pay opens the provider's own hosted page, so card details never touch
this site. The student comes back to `/join/paid/<reference>`, which asks the
provider directly whether the money arrived. The page checks again every few
seconds until the provider confirms.

The student gets the seat only after all of these hold:
1. A provider event arrived, either a signed webhook or the return page.
2. The server re-verified the payment with the provider's API. Paystack is
   checked with `GET /transaction/verify/{reference}`, Flutterwave with
   `GET /v3/transactions/{id}/verify`, and Stripe by retrieving the Checkout
   Session.
3. The reference, currency and amount (at least the stored price) all match.

The `payments` row moves from `pending` to `paid` only once, so webhook
retries and page refreshes cannot admit a student twice or count a payment
twice. A short payment or a wrong currency is marked `failed` with a reason,
and no seat is given. Lecturers see what has been collected for each class.
School admins can read every payment at their school.

Setup:
1. Apply migration `055_class_payments.sql`.
2. Set `PAYMENT_PROVIDER` and that provider's keys (see `.env.example`).
3. Point the provider's webhook at
   `https://<domain>/api/webhooks/payments/<paystack|flutterwave|stripe>`.
   - Paystack signs with the secret key in `x-paystack-signature`.
   - Flutterwave sends the dashboard's secret hash in `verif-hash`; set the
     same value as `FLW_WEBHOOK_HASH`.
   - Stripe needs `checkout.session.completed`,
     `checkout.session.async_payment_succeeded`,
     `checkout.session.async_payment_failed` and `checkout.session.expired`.
     Set its `whsec_` secret as `STRIPE_WEBHOOK_SECRET`.
   On school subdomains the webhook can use the root domain, because
   references are unique across all schools.
4. Make a test payment with the provider's test keys before going live.

Limits today:
- All money lands in the platform's one provider account. Paying each school
  its share is done by hand for now. Paystack subaccounts or Stripe Connect
  are the next step for automatic splits.
- Paystack's newer `Paystack-Signature` header is not read yet. The
  `x-paystack-signature` header is checked, and Paystack still sends it.
- Refunds are made from the provider's dashboard. They do not remove the
  student from the class.
