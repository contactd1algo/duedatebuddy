# DueDateBuddy

A persistent AI homework coach for high school students. It pulls in assignments from wherever they live, plans work blocks, and texts the student when each block starts. If the student goes quiet, it keeps following up, kindly and persistently, and loops in a parent only when a deadline is at risk. The student never has to open an app or remember to check in.

This is the MVP prototype. Product concept: [Persistent AI Homework Coach: Product Concept](https://claude.ai/artifact/RTHPhyUdx8yZ7eKKxiyvr6).

## Try it in your browser (nothing to install)

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/contactd1algo/duedatebuddy?ref=feat/mvp-prototype)

Click the button. On the setup page, paste a Claude API key into **ANTHROPIC_API_KEY** (create one at platform.claude.com) to turn on the real AI coach, or leave it blank for basic templates. Then **Create codespace**. Setup takes 2 to 3 minutes the first time; the app then opens in a new tab. Add `/simulator` to the address. Stop the codespace when you're done (github.com/codespaces) to save your free hours.

To add a key to a codespace you already made: GitHub → Settings → Codespaces → Secrets → New secret named `ANTHROPIC_API_KEY`, give it access to this repo, then stop and restart the codespace.

## Run it locally (no keys needed)

```bash
npm install
cp .env.example .env.local      # SIM_MODE=1 by default: no real texts
npm run seed                    # demo family, clock set to 3:00pm
npm run dev
```

Open http://localhost:3000/simulator. You are the student's phone. Use **+15m / +1h** to fast-forward and watch the coach follow up when you don't answer, or reply `1` (started), `2` (later), `3` (stuck), `done`, or anything in your own words. To see the parent dashboard, open http://localhost:3000/login and enter the demo parent number `+15550002222`. In simulator mode no text is sent, so the code appears on the screen.

Without `ANTHROPIC_API_KEY`, the coach uses built-in message templates and keyword parsing, so the whole loop still runs. Add a key to get Claude-written messages, free-text understanding, and photo reading.

## How it works

```
 Homework sources                       Coach engine                        Channels
 ─────────────────                      ────────────                        ────────
 Google Classroom  ┐                    planner.ts    earliest-deadline-    Twilio SMS
 Canvas            ├─ sync every 3h ─┐               first work blocks     (voice: off)
 Calendar feeds    ┘                 │                                      Parent SMS
 (Schoology, Blackboard, Brightspace,├─► ingest ─►  escalation.ts  pure ─►  Simulator
  Moodle, PowerSchool, any .ics)     │              state machine per        (SIM_MODE)
 Photo / screenshot by text ┐        │              block, quiet hours,
 Forwarded teacher email    ├─ Claude┘              caps
 Pasted text, plain SMS     ┘ extracts              engine.ts  tick() every minute
 Web form                                           coach/claude.ts  words only
```

**Claude decides the words, code decides the timing.** `escalation.ts` is a pure, fully tested state machine that controls when anything is sent. Claude (`coach/claude.ts`, `intake/extract.ts`) writes messages, reads replies, extracts assignments from photos and emails, and checks proof-of-completion photos. A model can never cause extra messages.

### The escalation ladder

| Rung | When | Message |
| --- | --- | --- |
| 1 Reminder | block starts | first step + quick replies (1 / 2 / 3) |
| 2 Follow-up | no reply after 15 min | light check-in |
| 3 Direct | no reply after 30 more min, repeated twice, 20 min apart | firm, short, due date |
| 4 Call | optional, off by default | AI voice call |
| 5 Parent | due within 24h, or 3 missed blocks in a week | student is told first, then parent gets a factual alert |

Any reply resets to rung 0. Snoozes are capped (2 per block, 45 min max). A missed block is rescheduled automatically. Only one ladder runs at a time per student. Intervals stretch or tighten with the parent-set intensity (earned autonomy).

### Homework sources

| Source | How | Knows "turned in"? |
| --- | --- | --- |
| Daily check-in | on school days the coach asks for the homework list and follows up twice; answers by text or photo | n/a |
| Google Classroom | OAuth, read-only scopes ([setup guide](docs/GOOGLE-CLASSROOM-SETUP.md)) | yes |
| Canvas | student access token, Planner API | yes |
| Any calendar feed | paste the webcal/https link (Schoology, Blackboard, Brightspace, Moodle, PowerSchool, Canvas, Teams, Google Calendar) | no |
| Photo or screenshot | text it to the coach (student or parent): planner page, syllabus, whiteboard, Classroom to-do screenshot | n/a |
| Parent texts | parent texts or forwards homework to the coach number; the student is told what was added | n/a |
| Forwarded email | `hw+<code>@INTAKE_EMAIL_DOMAIN` (Postmark or SendGrid inbound) | n/a |
| Add homework box | dashboard: type a list, paste a teacher email, or add a photo | n/a |
| Plain text | one per line, "bio lab due fri" / "math 4.3 tmrw"; works without AI | n/a |

Schools often block outside apps from student Google accounts, so the app never depends on Classroom: see [Adding homework without Classroom](docs/ADDING-HOMEWORK.md).

Adding a new LMS means writing one `SyncAdapter` (`src/lib/intake/types.ts`) that returns `IntakeItem`s. Everything flows through `ingest()`, which dedupes by source and id, closes submitted work, and replans.

### Proof of completion

"Done" from the student is a claim, not completion. The assignment moves to **says done, needs proof** and stops being scheduled, and the coach asks for evidence:

| Evidence | Result shown to parent |
| --- | --- |
| Class site shows it turned in (Classroom, Canvas; checked right away when the student says done) | turned in (verified on class site) |
| Photo of the finished work, checked by Claude against the task | done (photo checked by AI) |
| Link to the work (e.g. a Google Doc) | done (link to work) |
| Photo while AI is off | done (photo, not checked) |

No proof after 45 minutes gets a reminder, and another after 3 hours. Unverified work is listed in the parent's daily digest. "Not yet" puts the assignment back on the plan with more time.

### Help when stuck

With Claude on, a stuck student gets real teaching: a plain-language explanation with an everyday example, a worked example of a similar problem, or where to look in their notes, then a small task ("write it in one sentence and text it to me") and specific feedback on their attempt. It never writes work they could hand in. With AI off, a simple guided flow gives concrete steps instead.

## Login and verification

There are no passwords. Parents log in with their mobile number and a 6-digit code sent by text.

- **Signup:** the form is checked, then the parent gets a code. Nothing is saved as a family until the code is entered, so nobody can sign up a number they don't own.
- **Student opt-in:** after signup the student gets one welcome text. No coaching texts go out until the student replies YES (STOP declines). The dashboard shows "Waiting for ... to reply YES" with a resend button, and the parent gets a text when the student agrees. A crisis message is still answered before opt-in.
- **Codes:** 6 digits from a secure random generator, valid for 10 minutes, 5 guesses, then a new code is needed. At most 3 codes per number per 15 minutes, 10 per day, and 10 per IP address per hour. Login doesn't reveal whether a number has an account.
- **Sessions:** a random 256-bit token in an HttpOnly, SameSite=Lax cookie (Secure over HTTPS), valid for 30 days. Only SHA-256 hashes of codes, sessions and sign-in challenges are stored. Parents can log out, or log out on all devices.
- **Google Classroom sign-in** uses a one-time random state bound to the logged-in family, so a callback can't be replayed or forged.
- **Simulator mode** sends no texts, so the code is shown on the verify page instead.

## Safety and privacy

- **Consent:** the parent proves they own their number with a texted code, then consents. The student gets a welcome text and must reply YES themselves before any reminder is sent. Under-13 signups are blocked (COPPA).
- **STOP / START** honored immediately (Twilio also enforces STOP at the carrier level).
- **Quiet hours:** nothing is sent overnight (default 9:30pm to 7am) or during school on weekdays (until 3pm by default; both set by the parent). Message caps (4/hour, 14/day). All enforced in the state machine.
- **Wellbeing:** every inbound text goes through a keyword check, then Claude. Crisis signals pause all nudging for 24h, send 988 and Crisis Text Line resources, alert the parent, and log a risk event for human review. Concern signals soften the reply.
- **Transparency:** every parent message is on the student's timeline too.
- **Academic integrity:** the coach explains and breaks tasks down, but is instructed never to produce work the student could hand in.
- **Data:** LMS access is read-only; student data is used only for coaching.

This is a starting point, not legal advice. Before real students: privacy and TCPA review, A2P 10DLC registration, a published privacy policy, and a risk-review process.

## Configuration

See `.env.example`. Key settings:

- `DATABASE_URL`: Postgres. Empty means embedded PGlite in `./.data` (dev, simulator, tests).
- `SIM_MODE=1`: no real texts; enables `/simulator` and its clock controls.
- `ANTHROPIC_API_KEY`, `COACH_MODEL` (default `claude-opus-5-5`, with server-side refusal fallbacks enabled). For lower cost at scale, set `COACH_MODEL=claude-haiku-5-5` and compare message quality.
- `TWILIO_*`: set the messaging webhook to `/api/twilio/inbound`. Signatures are validated.
- `GOOGLE_CLIENT_ID/SECRET`: OAuth redirect `/api/google/callback`. Step by step: [docs/GOOGLE-CLASSROOM-SETUP.md](docs/GOOGLE-CLASSROOM-SETUP.md).
- `INTAKE_EMAIL_DOMAIN/SECRET`: forwarding-address intake.
- `CRON_SECRET`: protects `/api/cron/tick`. `vercel.json` runs it every minute; elsewhere use `npm run worker`.
- `SMS_ALLOWLIST`: comma-separated numbers. When set, texts, calls and login codes to any other number are dropped. Use it for every real-phone test, and include the parent's number so the login code arrives.
- `APP_URL`: also decides whether the session cookie is marked Secure (any `https://` address).

## Hosting

**DigitalOcean Droplet (one $6 server, fixed price):** see [deploy/droplet/README.md](deploy/droplet/README.md). Docker Compose runs the app with its built-in scheduler (`RUN_SCHEDULER=1`) and embedded database, behind Caddy for automatic HTTPS, plus a nightly backup script.

**Render:** `render.yaml` deploys the app, the every-minute worker and Postgres on Render at fixed monthly prices (Render → New → Blueprint). Step-by-step guide for a first test with a real phone: [docs/TESTING-WITH-A-REAL-PHONE.md](docs/TESTING-WITH-A-REAL-PHONE.md).

## Development

```bash
npm test          # 69 tests: ladder, planner, time zones, safety, intake parsers, homework check-in, login and opt-in, end-to-end engine
npm run typecheck
npm run build
```

## Known gaps (next steps)

- **One parent per family:** login is tied to the parent number from signup. A second parent or guardian login is a next step.
- **Production config checks:** the app should refuse to start without `TWILIO_AUTH_TOKEN` and a real `CRON_SECRET`, or with `SIM_MODE=1` in production. See the security analysis.
- **Secrets at rest:** Canvas tokens and Google refresh tokens are stored as plain JSON. Encrypt them (KMS or libsodium) before launch.
- Feed URL fetching blocks obvious private addresses but doesn't re-check DNS (SSRF hardening).
- Student-facing web view of their own timeline; parent replies by SMS.
- Weekly recap and automatic intensity tuning; time estimates learned from history.
- AI voice calls (rung 4) are implemented but off; they need separate voice consent.
- Admin queue for reviewing risk events.
