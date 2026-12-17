# Workday boards: fetched from your PC

Workday (Adobe, NVIDIA, Intel, Salesforce, PayPal, Mastercard, Cadence, Autodesk, Broadcom, HP, Target, Thomson Reuters,
Workday) refuses requests from GitHub's servers with **HTTP 429**, however few the Radar sends. So the GitHub Radar no longer
calls Workday itself. Your PC does it instead:

1. Every 15 minutes `npm run workday:relay` downloads the radar's latest data into a throwaway copy, checks the Workday
   boards from your PC's internet connection, and uploads Workday's answers, encrypted with your `DATA_KEY`, to the
   `workday-relay` branch of your private data repository. It never changes your data, sends Telegram messages or calls Gemini.
2. The next GitHub run uses those answers: new jobs, Telegram alerts, fit scores and closures work exactly as for every other board.

Every other board stays on GitHub, 24/7, as before.

## Set up (once, ~2 minutes)
Needs what `npm run dashboard` already uses: this project folder with `npm install` done, and `DATA_REPO_URL` + `DATA_KEY` in `.env`.

In the project folder, in PowerShell:
```
powershell -ExecutionPolicy Bypass -File scripts\install-workday-task.ps1
```
It does one test run (you should see `✔ … Workday: 13/13 boards fetched …`), then registers the scheduled task
**Hiring101 Workday relay**. It runs in the background with no window. Its log is `storage\workday-relay.log`.

## Good to know
- Workday boards update only while your PC is **on and signed in**. Asleep or off: they pause and catch up when it's back.
  If your PC sends nothing for 6 hours, Telegram tells you quietly (at most twice a day).
- A board that fails on your PC fails the same way on the Radar, so Sources still shows real problems.
- Stop it: `Unregister-ScheduledTask -TaskName "Hiring101 Workday relay" -Confirm:$false`. To let GitHub call Workday
  directly again, remove `WORKDAY_VIA_PC` from `.github/workflows/radar.yml`.
