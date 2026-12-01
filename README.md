# Hiring101 — Off-campus Job Radar

A personal job radar for an Indian 2027-batch fresher. It watches company career boards directly, rings your phone on Telegram within minutes of a matching role going live, tells you whether your resume will clear the ATS, and tracks every application.

## What it does

**Job Radar (core)**
- Polls career boards directly: Greenhouse, Lever, Ashby, SmartRecruiters, Workday, Oracle Recruiting Cloud, Amazon and Microsoft, and removes a job from the app (and marks its Telegram alert closed) when the company takes it down.
- Contact companies are checked every **1 min**, companies that posted fresher roles in the last 30 days every **3 min**, and everyone else every **5 min**.
- Instant rule filtering (no AI wait): India location, your roles, seniority/level, years of experience, batch years, CGPA/percentage cutoffs, backlogs, bonds, Master's-only roles.
- **Telegram alert with sound for every match**, labelled 🔴 dream / 🟡 good / ⚪ worth a look, with Apply-form, Pipeline, Mute and Dismiss buttons. Gemini Flash-Lite adds a fit score a few seconds later by editing the same message.
- Apply Now lane (under 2 h old, eligible, good fit) and your **apply speed** (posting → applied, goal < 2 h).
- Ghost/evergreen detection, repost tracking (♻️), duplicate-location merging, hiring-surge alerts (📈), new-grad drive detection (🎓).
- Source health strip, contact-feed-down alerts, and a **watchdog** (healthchecks.io) that messages you if the Radar stops.
- Auto-discovery: probes ~460 company names (and anything you import) to find their boards. Paste hundreds of names or careers URLs in **Sources → Add companies** to grow the watchlist into the thousands.

**ATS Check**
- Parses your Overleaf PDF the way an ATS does (text, sections, broken glyphs, icons, columns, page count).
- Score = must-have keywords 60% + nice-to-have 20% + parseability 20%. Verdict: **Pass ≥ 75**, **Borderline 55–74**, **Likely filtered < 55** or any knock-out filter.
- Gemini Flash suggests **where** each missing keyword belongs in your resume, and only when your resume shows related real work.

**Pipeline**
- Kanban: Saved → Applied → Online Assessment → Technical → HR → Offer / Rejected / Ghosted (drag and drop).
- Next step + due date with Telegram reminders, OA-expiry nudge, 14-day ghosting nudge, response rate by channel, funnel.

## Free setup: radar on GitHub, dashboard on your PC
No card, no server, nothing left switched on: GitHub runs the radar every 15 minutes and Telegram rings your phone.
Follow **docs/GITHUB_ACTIONS.md**. Then use `npm run dashboard` on your PC whenever you want the Radar, Pipeline and ATS pages.
Tests for this mode: `npm run test:actions`.

## Run it locally (Windows/macOS/Linux)

Requires Node.js 22+.

```bash
npm install
copy .env.example .env      # macOS/Linux: cp .env.example .env  — then fill it in
npm run dev                 # terminal 1 → http://localhost:3000
npm run worker              # terminal 2 → the Radar (polling + Telegram)
```

To see the UI with sample data first: `set DATABASE_PATH=data/demo.db && npm run seed:demo` (PowerShell: `$env:DATABASE_PATH="data/demo.db"; npm run seed:demo`), then start `npm run dev` with the same `DATABASE_PATH`.

Your laptop sleeps, so for real alerts run it 24/7 on the free Oracle VM: **[docs/DEPLOY_ORACLE.md](docs/DEPLOY_ORACLE.md)**.

## Can I trust it? How it's tested

| Command | What it proves | Network needed |
|---|---|---|
| `npm test` | 69 automated tests: every job-board adapter against response formats taken from the live APIs, the filtering rules (batch, experience, CGPA, seniority, India), ATS scoring, every API route, Telegram alerts/buttons/retries, Gemini scoring, reminders and auto-discovery | No |
| `npm run test:e2e` | Starts the **real worker** against a simulated internet and checks that a new posting becomes exactly one ringing Telegram alert in seconds, and that the senior role next to it does **not** alert | No |
| `npm run doctor` | **Live self-check on your machine:** fetches every contact company's feed plus one board per platform, checks job details parse, validates your Telegram bot (sends a test alert), makes one real Gemini call, pings the watchdog and reports the worker heartbeat | Yes |

The same live self-check is in the app under **Settings → Self-check**. Run it after setup, and whenever something feels off.

**Safety nets built in**
- Alerts are retried 3 times, and a sweeper re-sends any match from the last 6 hours that never got through (Telegram outage, restart).
- A job feed that breaks shows up as "Erroring" in Sources. If one of your contact companies fails 3 times in a row, Telegram warns you.
- If the whole Radar stops, healthchecks.io messages you within about 10 minutes.
- The first check of each company only records existing jobs, so restarts never flood you.

## First-time setup checklist

1. **Telegram:** create a bot with @BotFather → `TELEGRAM_BOT_TOKEN` → start the worker → send `/start` to your bot. In Telegram, give the bot chat its own notification sound.
2. **Gemini:** free key from aistudio.google.com → `GEMINI_API_KEY`. Models are auto-selected (newest Flash-Lite for fit, newest Flash for keyword fixes).
3. **Resume:** upload your Overleaf PDF in *ATS Check*.
4. **Settings:** set your CGPA, %, cities and contact names (*Sources* → tick Contact).
5. **Watchdog:** `HEALTHCHECK_URL` from healthchecks.io with its Telegram integration.
6. **Run `npm run doctor`** (or Settings → Self-check). Fix anything red before relying on it.

## Notes and limits

- Run the worker in **one place only** (your laptop *or* the VM). Two workers on the same Telegram bot fight over button taps.

- **Google and Deloitte** don't expose a public job feed this app can read. They're listed in Sources as "No public feed", so check their careers sites manually.
- LinkedIn and Naukri are deliberately **not** scraped (against their terms, and it gets you blocked).
- All 13 Workday boards in the seed list (Adobe, NVIDIA, Salesforce, Intel, PayPal, Target, Mastercard, HP, Broadcom, Autodesk, Workday, Thomson Reuters, Cadence) were opened live on 1 Dec 2026. Walmart, Dell and Expedia are not on a public Workday board, so they are not in the list.
- **Closed history is kept forever.** Closing never deletes a job: it moves to the Radar's **Closed history** tab with when it closed, how long it was open and why it was marked closed. Back up `storage/hiring101.db` (it holds this history, your Pipeline and your settings).
- **Closed postings disappear.** When a company takes a job down it leaves the feed and Apply-Now lane, its Telegram alert is edited to "❌ Posting closed" with the buttons removed, and a saved job in Pipeline shows "Posting closed". Greenhouse, Lever, Ashby and SmartRecruiters list every open job, so a job missing from two polls in a row is closed (an empty or glitchy response never closes anything). Workday, Oracle, Amazon and Microsoft only list the newest jobs, so every 3 minutes the worker asks the board directly about older tracked jobs; a "not found" answer closes them, and an unclear answer never does.
- On Gemini's free tier, Google may use prompts to improve its products. Fit scoring sends your About-you summary, resume skills and public job descriptions. Keyword-fix suggestions also send your resume text. Contact names and your pipeline never leave your server. Turning on Gemini billing stops the data use.

## Safety nets added in the gap audit
- **Mass-closure brake**: if ≥5 and ≥80% of a company's checked jobs look closed at once, the app first re-checks a job the board still lists. If that check fails (outage / changed format) nothing is closed and a source-down event is logged.
- **No alerts for closed postings**: a job that is already closed never triggers a Telegram alert.
- **Automatic backups**: once a day the worker saves a full snapshot (jobs, closed history, pipeline, settings) to `storage/backups/`, keeping the newest 7.
- **Long Telegram messages** are trimmed below Telegram's 4096-character limit.
- **Retired sources** (`retired` list in `data/seed/companies.json`) are switched off in existing databases, not just new ones.
- **Self-check** now also confirms each board's closed-job check agrees that a currently listed job is open.
- A Telegram "409 conflict" now logs a plain explanation (two copies running with one bot token).

## Second audit pass
- **Telegram HTML failures**: if Telegram rejects an alert's formatting, it is resent as plain text instead of retrying forever.
- **Missed-alert catch-up** now covers 24 h (was 6 h), still-open postings only.
- **Automatic tidy-up (every 6 h)**: events older than 60 days and the full text of postings closed 90+ days ago are trimmed. Closed-history rows, pipeline jobs and your settings are never touched.
- **Stuck "Fit scoring…"**: after 3 failed Gemini attempts the alert stops showing it, and scoring is retried for 2 days.
- Worker survives unexpected errors (Docker restarts it if it truly dies); the app has no login page, so on a server Caddy asks for a password and on your PC the dashboard only listens on localhost.

## "Not covered" list (Sources page)
Open **Sources → Not covered — check these by hand**. It shows:
- companies with **no readable job feed** (Google, Deloitte, TCS, Infosys, Wipro, Cognizant, Accenture, Capgemini, Zoho), each with a link to its careers page. These were checked on 1 Dec 2026; the Radar cannot alert you about them;
- boards whose feed is **failing right now**;
- company names where **auto-discovery found no board** (Greenhouse / Lever / Ashby / SmartRecruiters).
If you learn that one of them uses a supported platform, paste its careers link in "Add companies" and it joins the Radar.

## Look and feel
The app uses self-hosted fonts (Fraunces, Instrument Sans). After updating, run `npm install` once so they are installed.
