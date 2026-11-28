# Adding homework without Google Classroom

Many schools block outside apps from student Google accounts. DueDateBuddy is designed so that doesn't matter much: **the coach asks for the homework list itself**, every school day, and keeps asking until it gets an answer. Nobody has to remember to open an app.

Here are the ways homework gets in, from least effort to most.

## 1. The daily check-in (automatic, on by default)

On school days, the after-school kickoff text asks the student:

> What homework did you get today? Text it, one per line (like "math p.112 due tmrw"), or send a photo of your planner, the board, or your Classroom to-do screen. Reply NONE if there's nothing new.

- **No answer?** It asks again after 45 minutes and after 2 hours. Then the parent's evening summary says "Didn't send today's homework list".
- **NONE** is a fine answer. The summary says "Said there was no new homework today".
- **It confirms everything it adds:** "Added 2: Math p.112 (due Wed 12/2), Biology Lab report (due Fri 12/4)."
- **It won't talk over a work block.** If the student is in the middle of a reminder sequence, the follow-up waits.
- **Classroom connected?** It asks only "Any homework today that isn't on your class site?"
- Turn it off per student in **Settings** on the dashboard.

**Tip for students:** the fastest answer is a screenshot of the Google Classroom **To-do** page (in the Classroom app: the menu → To-do). Even when the school blocks outside apps, the student can still see their own Classroom, and a screenshot of it works.

## 2. Text it from the parent's phone

Parents can text the coach number directly:

- Type it: `Spanish vocab quiz fri` / `algebra worksheet tmrw`, one per line.
- Forward a teacher's text or email, or a message from the school app.
- Send a **photo or screenshot**: a printed syllabus, a teacher's newsletter, the class website.

With more than one student, start with the name: `Leo: math p.5 due tmrw`.

The coach replies with what it added, and tells the student "Sam added homework: ...", so nothing is added behind their back.

## 3. The dashboard "Add homework" box

At the top of each student's section. Type or paste a list, paste a whole teacher email, or (with AI on) add a photo or screenshot. One click adds everything and updates the plan. "Add one with an exact date and time" is still there for precise entries.

## 4. Typing format

The built-in reader understands these without AI. With AI on, Claude also handles free-form text and messy emails.

| You type | It reads |
| --- | --- |
| `math p.112 1-20 due tmrw` | Math: P.112 1-20, due tomorrow 8:00 AM |
| `bio lab report fri` | Biology: Lab report, due Friday 8:00 AM |
| `english: read ch 6 by monday` | English: Read ch 6, due Monday 8:00 AM |
| `spanish vocab 12/4 at 11:59pm` | Spanish: Vocab, due Dec 4, 11:59 PM |
| `history essay next wed` | History: Essay, due Wednesday of next week |
| `chem worksheet due tonight` | Chemistry: Worksheet, due tonight 11:59 PM |
| `Gatsby response` (right after the check-in) | due the next school day |

Work is due at 8 AM (the start of school) unless a time is given. Common class names and short forms (math, alg, bio, chem, eng, apush, gov, spanish...) become the class.

## 5. Set-and-forget: forward Classroom guardian emails

If the school turns on Classroom **guardian email summaries**, parents get a daily or weekly email listing what's due. You can auto-forward it to your student's homework address (shown on the dashboard as `hw+<code>@...`, when email intake is set up):

1. In Gmail: **Settings → Forwarding and POP/IMAP → Add a forwarding address** → paste the `hw+...` address.
2. Gmail sends a confirmation code to that address. It appears in your dashboard's **Message log** as "Email in". Enter it in Gmail.
3. Create a filter: **From** `no-reply@classroom.google.com` → **Forward it to** the `hw+...` address.

Teacher emails and newsletters can be forwarded the same way. Email intake needs `INTAKE_EMAIL_DOMAIN` and an inbound email provider (see `.env.example`).

## 6. Other automatic options worth trying

- **A school calendar feed:** many school systems (Schoology, Canvas, PowerSchool, Brightspace, Blackboard, Moodle) offer an iCal/webcal link to the student's calendar. Paste it under "Any school calendar feed".
- **Canvas:** a student access token works even when Google apps are blocked.
- **Ask the school** to allow the app: see [Connecting Google Classroom](GOOGLE-CLASSROOM-SETUP.md#asking-the-school-to-allow-it).
