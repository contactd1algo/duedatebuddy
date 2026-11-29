# Connecting Google Classroom

With Classroom connected, DueDateBuddy pulls your student's assignments and due dates every 3 hours, and marks work done as soon as Classroom shows it **Turned in**. Access is read-only: the app can't post, submit or change anything.

Setup takes about 20 minutes, once. You need a Google account of your own (any Gmail works) to create the app's credentials, and your student's school Google account to connect.

> Many school districts block outside apps for student accounts. If yours does, skip to [Adding homework without Classroom](ADDING-HOMEWORK.md): the app is built to work well without it.

## Shortcut on the Droplet

On the Droplet, a script does steps 1 and 4 for you and guides you through 2 and 3 with direct links and the exact values to paste:

```bash
cd ~/duedatebuddy/deploy/droplet
git pull
bash google-setup.sh                 # app name defaults to HWDueBy
APP_NAME="My App" bash google-setup.sh   # or pick another name
```

It signs you in to Google Cloud (you paste a code from your browser), creates the project, turns on the Classroom API, then asks for the client ID and secret, saves them to `.env` and restarts the app. Google offers no way to automate the consent screen or the OAuth client for personal apps, so those stay as clicks. Then continue at step 5 below.

## 1. Create a Google Cloud project (5 min)

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and sign in with **your own** Google account (not the student's school account).
2. Top bar → project picker → **New project**. Name it `DueDateBuddy` → **Create**, then select it.
3. Menu → **APIs & Services → Library**. Search for **Google Classroom API** → **Enable**.

## 2. Set up the consent screen (5 min)

Menu → **Google Auth Platform** (called "OAuth consent screen" in older consoles).

1. **Branding:** app name `DueDateBuddy`, your email as the support and developer contact. Add your domain (for example `yourdomain.com`) under authorized domains.
2. **Audience:** user type **External**.
3. **Data access → Add or remove scopes.** Paste these two and add them:
   - `https://www.googleapis.com/auth/classroom.courses.readonly`
   - `https://www.googleapis.com/auth/classroom.coursework.me.readonly`
4. **Audience → Test users → Add users:** add your student's school email address.

### Testing vs. production (important)

While the app's status is **Testing**, Google lets only your listed test users sign in, and **the connection expires after 7 days**. You'd have to click Connect again every week.

For ongoing use with your own family, go to **Audience → Publish app** to move it to **In production**. Your app isn't verified by Google, so the sign-in screen shows "Google hasn't verified this app": click **Advanced → Go to DueDateBuddy (unsafe)** to continue. That's expected for a personal app, and up to 100 people can use an unverified app. Offering it to the public later needs Google's verification review.

## 3. Create the OAuth client (3 min)

1. **Google Auth Platform → Clients → Create client.**
2. Application type: **Web application**. Name: `DueDateBuddy web`.
3. **Authorized redirect URIs → Add URI:**
   - `https://app.yourdomain.com/api/google/callback` (your real `APP_URL` + `/api/google/callback`, exactly)
   - Testing in Codespaces too? Also add `https://<your-codespace>-3000.app.github.dev/api/google/callback`.
4. **Create.** Copy the **Client ID** and **Client secret**.

## 4. Add the credentials to the app (2 min)

Add these to your settings and restart the app:

```bash
GOOGLE_CLIENT_ID=1234567890-abc...apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
```

- **Droplet:** edit `deploy/droplet/.env`, then `docker compose up -d`.
- **Render:** Environment → the `duedatebuddy-settings` group → add both → the services redeploy.
- **Codespaces:** add them to `.env.local`, then restart `npm run dev`.

`APP_URL` must be your real address, because it's used to build the redirect URI.

## 5. Connect your student (2 min)

1. Log in to the dashboard → your student's section → **Connect Google Classroom**.
2. Sign in with the **student's school account** (use a private window if your browser is signed in to your own account).
3. Allow the two read-only permissions.
4. You're sent back to the dashboard with "Google Classroom connected and synced". Assignments appear in the list, and the source shows its last sync time.

## Troubleshooting

| What you see | What it means | Fix |
| --- | --- | --- |
| `Error 400: redirect_uri_mismatch` | The redirect URI in step 3 doesn't match `APP_URL` exactly | Check https, the domain, and no trailing slash |
| `Access blocked: DueDateBuddy has not completed the Google verification process` | The student isn't a test user while the app is in Testing | Add them in step 2.4, or publish the app |
| `Error 400: admin_policy_enforced` or "This app is blocked" / "not approved by your admin" | The school blocks outside apps | Ask the school's IT admin (below), and use [Adding homework without Classroom](ADDING-HOMEWORK.md) meanwhile |
| Connected, but sync shows `invalid_grant` after a week | The app is still in Testing (7-day limit) | Publish the app (step 2), then Connect again |
| A class is missing | Only active classes and published assignments with due dates are pulled | Assignments without a due date are skipped by design |

## Asking the school to allow it

School Google admins can trust a specific app in **Admin console → Security → Access and data control → API controls → Manage third-party app access**. Send them:

- The app name (`DueDateBuddy`) and your **Client ID** from step 3.
- The two read-only scopes listed in step 2.
- That it only reads your own child's classes and coursework, for your family's use.

Some districts say no as a policy. That's fine: the daily check-in and the other options in [Adding homework without Classroom](ADDING-HOMEWORK.md) cover it.

## Disconnecting

Dashboard → the Google Classroom source → **Remove**. To revoke access on Google's side too, the student opens [myaccount.google.com/permissions](https://myaccount.google.com/permissions) and removes DueDateBuddy.
