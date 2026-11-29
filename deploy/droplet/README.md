# Hosting DueDateBuddy on a DigitalOcean Droplet

One small server runs everything: the app, the coach's every-minute check, and the database (stored in a folder on the server). Caddy handles HTTPS for your domain automatically.

**Cost:** Droplet about $6/month, optional backups about $1–2/month, domain about $10–15/year. Claude and Twilio are billed separately by usage.
**Time:** about 30 minutes.

## 1. Create the Droplet

1. In DigitalOcean: **Create → Droplets**.
2. Region near you, image **Ubuntu 24.04**, size **Basic, Regular, 1 GB RAM** (the $6 one).
3. Authentication: add an SSH key (recommended) or a strong root password.
4. Optional: turn on weekly **Backups**.
5. Create it and copy its **IP address**.

## 2. Point your domain at it

At your domain registrar (or DigitalOcean → Networking → Domains), add an **A record**:

| Type | Name | Value |
| --- | --- | --- |
| A | `app` (for app.yourdomain.com) | the Droplet's IP |

It can take a few minutes to start working.

## 3. Install and start the app

In DigitalOcean, open the Droplet and click **Console** (a terminal in your browser).

First, add 2 GB of swap (disk space used as spare memory). Building the app needs more than the 1 GB a $6 Droplet has; without swap the build hangs at "Creating an optimized production build". This is a one-time step, and the running app fits in 1 GB:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
free -h    # the Swap line should show about 2.0Gi
```

Then paste these lines one at a time:

```bash
curl -fsSL https://get.docker.com | sh
git clone -b feat/mvp-prototype https://github.com/contactd1algo/duedatebuddy /root/duedatebuddy
cd /root/duedatebuddy/deploy/droplet
cp .env.example .env
nano .env
```

In the editor, fill in at least `DOMAIN`, `APP_URL`, `ANTHROPIC_API_KEY`, the `TWILIO_*` values and `SMS_ALLOWLIST` (your phone and your kids' phones, comma-separated, like `+15551234567,+15557654321`). Change `CRON_SECRET` to any random text. Save with Ctrl+O, Enter, then exit with Ctrl+X.

The repo is private, so `git clone` will ask you to sign in. Use your GitHub username and a personal access token (GitHub → Settings → Developer settings → Fine-grained tokens, read-only access to this repo) as the password.

Then start it:

```bash
docker compose up -d --build
```

The first build takes 3–5 minutes. Open `https://app.yourdomain.com`. You should see the home page with a lock icon.

## 4. Connect Twilio

These steps work on a free **trial** account. Twilio reorganizes its menus often, so each step also has a direct link that skips them (you must be logged in to the Console):

| Page | Direct link | Menu (late 2026) |
| --- | --- | --- |
| Active numbers | [console.twilio.com/us1/develop/phone-numbers/manage/incoming](https://console.twilio.com/us1/develop/phone-numbers/manage/incoming) | Communications → Numbers & senders → Overview |
| Buy a number | [console.twilio.com/us1/develop/phone-numbers/manage/search](https://console.twilio.com/us1/develop/phone-numbers/manage/search) | Communications → Numbers & senders → Overview |
| Verified Caller IDs | [console.twilio.com/us1/develop/phone-numbers/manage/verified](https://console.twilio.com/us1/develop/phone-numbers/manage/verified) | Communications → Numbers & senders → Overview |

You can also type a page's name into the **Search** box at the top left.

### 4a. Get a phone number

1. Open **Buy a number** (link above).
2. Country: United States. Tick **SMS** (and **MMS** if offered, so photos work). Pick a number → **Buy**. On a trial account it's paid from the free credit.
3. It now appears under **Active numbers**. Only a number listed there is yours; a number that texted you from the home page's "Send an SMS" demo may be a shared one.

### 4b. Copy the values into `.env`

On the Console **Home** page, under your account name:

| `.env` setting | Where in Twilio |
| --- | --- |
| `TWILIO_ACCOUNT_SID` | **Account SID** (starts with `AC`) |
| `TWILIO_AUTH_TOKEN` | **Auth Token**: click the eye icon to reveal, or the copy icon |
| `TWILIO_FROM_NUMBER` | the number from 4a, as `+1XXXXXXXXXX` (no spaces or dashes) |

Then restart: `docker compose up -d`.

### 4c. Send replies to the app

1. Open **Active numbers** (link above) and click your number.
2. Open the **Configure** tab, scroll to **Messaging Configuration**.
3. **A message comes in**: Webhook, URL `https://app.yourdomain.com/api/twilio/inbound` (your `APP_URL` + `/api/twilio/inbound`), HTTP **POST**.
4. **Save configuration** at the bottom.

### 4d. Trial account only: verify each phone

A trial account can only text numbers you've verified, and every text starts with "Sent from your Twilio trial account".

1. Open **Verified Caller IDs** (link above) → **Add a new Caller ID**.
2. Enter the phone in `+1` format, choose **Text you**, and type in the code it receives.
3. Repeat for your own phone (it gets the login code) and each child's phone (they read you the code).

Put the same numbers on `SMS_ALLOWLIST` in `.env`.

### 4e. If texts don't arrive

**Monitor → Logs → Messaging** shows every message and its status.

| Error | Meaning | Fix |
| --- | --- | --- |
| 21608 | Trial account, number not verified | Add it in 4d |
| 30032 / 30034 | US carriers block unregistered numbers | Register the number: toll-free verification (**Messaging → Regulatory Compliance**) or A2P 10DLC "Sole Proprietor". Takes a few days; upgrading from trial is required |
| 11200 (on replies) | Twilio couldn't reach the webhook | Check 4c's URL matches `APP_URL` exactly and the site opens in a browser |
| Nothing in the log | The app didn't send it | `docker compose logs app`; `[allowlist] blocked` means the number isn't on `SMS_ALLOWLIST` |

When you're ready to text without the trial prefix or limits: **Billing → Upgrade**, then register the number (30032 row above).

## 5. Sign up your family

Open `https://app.yourdomain.com/signup` and fill in the form. You'll get a 6-digit code by text to confirm your number, and your student gets a welcome text they must answer YES to before reminders start. Afterwards, log in at `https://app.yourdomain.com/login` with your number and a texted code. Make sure both numbers are on `SMS_ALLOWLIST`. Then follow "Run the test" in [docs/TESTING-WITH-A-REAL-PHONE.md](../../docs/TESTING-WITH-A-REAL-PHONE.md).

## Google Classroom (optional)

Run `bash google-setup.sh` in this folder. It creates the Google Cloud project, turns on the Classroom API, walks you through the two screens Google requires you to click, and saves the client ID and secret to `.env`. Details: [docs/GOOGLE-CLASSROOM-SETUP.md](../../docs/GOOGLE-CLASSROOM-SETUP.md).

## Daily backups

```bash
crontab -e
```

Add this line, then save:

```
15 3 * * * /root/duedatebuddy/deploy/droplet/backup.sh >> /root/backups/backup.log 2>&1
```

Every night at 3:15am (server time) it saves the database to `/root/backups` and keeps 14 days. To keep copies off the server too, also turn on Droplet backups.

## Everyday commands

Run these from `/root/duedatebuddy/deploy/droplet`:

| Task | Command |
| --- | --- |
| See logs | `docker compose logs -f app` |
| Update to the latest code | `git pull && docker compose up -d --build` |
| Restart | `docker compose restart app` |
| Change settings | `nano .env`, then `docker compose up -d` |

The app restarts on its own after a crash or a server reboot.
