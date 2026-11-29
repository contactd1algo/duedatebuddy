# Testing with one real student phone

Goal: a private copy of DueDateBuddy on the internet that texts one test student (and you, as the parent), and can't text anyone else.

Time: about an hour of setup, plus waiting for US texting approval (see step 2).
Cost: about $20/month on Render, plus a few dollars of Twilio and Claude usage.

## 1. Get a Claude API key (5 min)

1. Sign in at platform.claude.com, add a payment method, and set a monthly spend limit (e.g. $10).
2. Create an API key. Keep it for step 3.

## 2. Get a texting number from Twilio (15 min, then approval wait)

1. Sign up at twilio.com. A free trial works for a first test (verify each phone under [Verified Caller IDs](https://console.twilio.com/us1/develop/phone-numbers/manage/verified); texts carry a "Sent from your Twilio trial account" prefix). Upgrade (add a card) to drop the prefix and the verified-numbers limit. Step-by-step for the current console: [deploy/droplet/README.md, step 4](../deploy/droplet/README.md#4-connect-twilio).
2. Buy a phone number with SMS ([Buy a number](https://console.twilio.com/us1/develop/phone-numbers/manage/search)). A **toll-free** number is the quickest to get approved for US texting.
3. Submit **toll-free verification** (Twilio Console → Messaging → Regulatory compliance). Describe the use: "Homework reminders to students and parents who opted in on our website. Reply STOP to opt out." Approval usually takes a few business days. Until it's approved, US carriers may block or filter messages.
   - Alternative: a local number with **A2P 10DLC** registration (a "Sole Proprietor" brand works for an individual). This also takes days.
4. Note your **Account SID**, **Auth Token** and the **phone number** (in +1XXXXXXXXXX format).

## 3. Deploy to Render (15 min)

1. Sign up at render.com with your GitHub account and give it access to the `duedatebuddy` repo.
2. **New → Blueprint**, pick `duedatebuddy`, branch `feat/mvp-prototype`. Render reads `render.yaml` and creates the app, the worker and the database.
3. Fill in the settings it asks for:

   | Setting | Value |
   | --- | --- |
   | `APP_URL` | `https://duedatebuddy.onrender.com` (the app's address, shown after the first deploy; update it if it differs) |
   | `SMS_ALLOWLIST` | your phone and the test student's phone, comma-separated: `+15551234567,+15557654321` |
   | `ANTHROPIC_API_KEY` | from step 1 |
   | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | from step 2 |

4. Click **Apply**. The first deploy takes about 5 minutes.

`SMS_ALLOWLIST` is the safety net: while it's set, the app drops any text or call to a number that isn't on it. Leave it set for the whole test.

## 4. Connect Twilio to the app (2 min)

Twilio Console → [Active numbers](https://console.twilio.com/us1/develop/phone-numbers/manage/incoming) → your number → **Configure** tab → **Messaging Configuration** → "A message comes in": Webhook, `https://<your APP_URL>/api/twilio/inbound`, HTTP POST → **Save configuration**.

This is how the student's replies reach the coach.

## 5. Sign up the test student (5 min)

1. Open `https://<your APP_URL>/signup`.
2. Parent: you, with your phone. Student: the test student's name and phone. Set when school ends (no texts before then on weekdays, default 3pm), homework start time and quiet hours.
3. Check the three consent boxes (make sure the student actually agrees) and tap **Text me a code**.
4. Enter the 6-digit code texted to your phone. That confirms your number and creates the account.
5. The student's phone gets a welcome text. **They must reply YES** before any reminders are sent. The dashboard shows "Waiting for ... to reply YES" until then, and you get a text when they agree.
6. Next time, log in at `https://<your APP_URL>/login` with your number and a new texted code.
7. Add homework in the dashboard's **Add homework** box (one per line, like `math p.112 due tmrw`), connect Google Classroom ([setup guide](GOOGLE-CLASSROOM-SETUP.md)) or Canvas, or just wait: on school days the coach asks the student for the list itself. See [Adding homework without Classroom](ADDING-HOMEWORK.md). The coach plans work blocks right away.

## 6. Run the test

- The coach sends a kickoff 15 minutes before homework time, then a reminder when each block starts.
- On a school day, the kickoff text also asks for today's homework list. Answer with a list, a photo, or NONE, or ignore it and watch the two follow-ups.
- Text homework from the parent phone too: it's added for the student, and they're told.
- Try: ignore it (watch it follow up, then text you as the parent if the deadline is close), reply `1`, `2`, `3`, describe where you're stuck, say `done`, send a photo of finished work, text a new assignment ("chem worksheet due monday").
- Everything sent and received shows on the dashboard's message log.
- To test faster, add an assignment due tomorrow morning, and in Settings set school end and homework start to a few minutes from now. (On weekends only night quiet hours apply.)
- The student can reply `STOP` at any time; `START` turns texts back on.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No texts arrive | Render → duedatebuddy-worker → Logs. `[allowlist] blocked` means the number isn't on `SMS_ALLOWLIST` (check +1 format). Twilio Console → Monitor → Messaging logs shows carrier errors (often "unregistered number" until verification is approved). |
| Replies get no answer | Twilio webhook URL in step 4, and `APP_URL` must match the address exactly (used to check Twilio's signature). Render → duedatebuddy → Logs. |
| No login code arrives | Your parent number must be on `SMS_ALLOWLIST` too. After 3 requests in 15 minutes you must wait. |
| Messages read like templates | `ANTHROPIC_API_KEY` missing or invalid; check the worker and web logs. |

## When the test is done

Remove `SMS_ALLOWLIST` only when you're ready for real families. Before that, see "Known gaps" in the README and the security analysis (encrypting stored school logins, production config checks).
