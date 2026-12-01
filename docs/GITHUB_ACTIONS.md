# Run Hiring101 for free on GitHub (no card, no server, no PC left on)

**What you get:** GitHub runs the radar every 15 minutes and Telegram rings your phone on every match.
Alerts usually arrive 10–25 minutes after a job goes live (occasionally longer when GitHub is busy).
The dashboard (Radar, Pipeline, ATS Check) opens on your PC whenever you want it.

**How your data stays private:** the code goes in a **public** repository (that is what makes GitHub Actions
unlimited and free). Your jobs, pipeline, settings and resume live in a second, **private** repository, and even
there they are encrypted with a key only you have. The public run log shows counts only, never company names or
anything about you.

Time needed: about 30–40 minutes, once.

---

## Part 1 — Put the radar on GitHub

### 1. Accounts and tools
1. Create a free account at **github.com** (no card needed).
2. On your PC, open PowerShell and check Git: `git --version`. If it isn't found, install **Git for Windows** from git-scm.com (defaults are fine).

### 2. Create the two repositories
On github.com → **+** (top right) → **New repository**:
1. Name **`hiring101-data`**, choose **Private**. Do **not** add a README. Create.
2. Name **`hiring101`**, choose **Public**. Do **not** add a README. Create.

### 3. Upload the code (public repository)
In PowerShell (replace `YOUR-USERNAME`):
```powershell
cd D:\Applications\Hiring101
git init -b main
git add .
git status
```
Look at the list: it must **not** contain `.env` or anything under `storage`. (They are excluded by `.gitignore`; if you see them, stop and tell me.)
```powershell
git commit -m "Hiring101"
git remote add origin https://github.com/YOUR-USERNAME/hiring101.git
git push -u origin main
```
A browser window may ask you to sign in to GitHub — that is Git asking for permission once.

### 4. Give the radar a key to your private repository (a "deploy key")
```powershell
cd $HOME
ssh-keygen -t ed25519 -f hiring101-deploy -C hiring101-radar
```
Press **Enter** twice when it asks for a passphrase (leave it empty). This makes two files: `hiring101-deploy` and `hiring101-deploy.pub`.

1. **`hiring101-data`** repository → **Settings → Deploy keys → Add deploy key**.
   Title `radar`. Paste the contents of `hiring101-deploy.pub` (`Get-Content hiring101-deploy.pub | Set-Clipboard` copies it).
   Tick **Allow write access**. Add.
2. **`hiring101`** repository → **Settings → Secrets and variables → Actions → New repository secret**.
   Name `DATA_DEPLOY_KEY`. Value: the whole private key (`Get-Content hiring101-deploy -Raw | Set-Clipboard`, then paste).
3. Delete both files from your PC afterwards: `Remove-Item hiring101-deploy, hiring101-deploy.pub`.

### 5. Make your encryption key
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```
Copy the line it prints. **Save it somewhere safe** (a password manager, or a note only you can read).
If you lose it, your saved data cannot be opened by anyone, including you.

### 6. Add the secrets
Still in **`hiring101` → Settings → Secrets and variables → Actions**:

| Tab | Name | Value |
|---|---|---|
| Secrets | `DATA_KEY` | the key from step 5 |
| Secrets | `TELEGRAM_BOT_TOKEN` | from **@BotFather** in Telegram (`/newbot`) |
| Secrets | `GEMINI_API_KEY` | free key from aistudio.google.com/apikey (optional, gives fit scores) |
| Secrets | `HEALTHCHECK_URL` | optional, see step 9 |
| **Variables** | `DATA_REPO` | `YOUR-USERNAME/hiring101-data` |

### 7. Start it
1. `hiring101` → **Actions** tab. If GitHub asks, click **I understand my workflows, go ahead and enable them**.
2. Click **Radar** → **Run workflow** → **Run workflow**.
3. After about 2 minutes the run turns green. Open it → **Radar run** to see a line like
   `radar run: 20 boards checked (…), 0 new postings, 0 alerts …`.
   The first run only records the jobs that already exist; alerts start with jobs posted after it.

From now on it runs every 15 minutes by itself.

### 8. Link Telegram
Open your bot in Telegram and send **/start**. The next run (within 15 minutes, or press **Run workflow** again)
links it and sends "Hiring101 Radar is running on GitHub". In the bot chat, pick a distinct notification sound.

Button taps on alerts (➕ Pipeline, Dismiss, Mute) are carried out on the next run; you then get a silent "✓" message.

### 9. Watchdog (recommended)
So you are told if the radar ever stops:
1. Sign up at **healthchecks.io** (free, no card). **Add Check** → Period **15 minutes**, Grace **1 hour**.
2. **Integrations → Telegram** → follow the steps.
3. Copy the check's ping URL into the `HEALTHCHECK_URL` secret.

### Staying on for years
- GitHub switches off timers in public repositories after 60 days without activity. The **Keep the radar on**
  workflow checks weekly, records a tiny commit when the repository has been quiet for 30 days, and switches the
  timer back on if needed. Nothing to do.
- If a run fails, GitHub emails you. The watchdog messages you on Telegram if runs stop altogether.
- Company websites change over time; failing boards show on the **Sources** page of the dashboard.

---

## Part 2 — The dashboard on your PC

1. In `D:\Applications\Hiring101`, copy `.env.example` to `.env` and fill in:
   - `DATA_REPO_URL=https://github.com/YOUR-USERNAME/hiring101-data.git`
   - `DATA_KEY=` the same key as step 5
   - `GEMINI_API_KEY=` (optional, for ATS keyword fixes)
   - Leave `TELEGRAM_BOT_TOKEN` empty on your PC.
2. Once: `npm install`
3. Each time you want the dashboard: **`npm run dashboard`**, then open **http://localhost:3000**.
   It downloads the radar's latest data first, saves your edits every 5 minutes while open, and once more when
   you press **Ctrl+C**. (`npm run sync` does a one-off sync without opening anything.)
4. First time: fill in **Settings** (About you, the referral line, CGPA, cities) and upload your resume in
   **ATS Check**. The radar picks them up on its next run.

**Do not run `npm run worker` anymore** — the radar now runs on GitHub, and two radars would fight over Telegram.

---

## Good to know
- **Cost:** ₹0. GitHub Actions is free for public repositories.
- **What is public:** the code, including the list of companies it watches. Your data, settings, resume, contact
  names and pipeline are only in the private repository, encrypted.
- **Updating the code later:** run `git pull` before `git push` (the keep-alive may have added a commit).
- **Lost DATA_KEY:** make a new one, update the secret and your `.env`, delete and re-create `hiring101-data`
  (re-add the deploy key). You start with an empty history.
- **Faster alerts later:** if you ever get an always-on machine, the same code runs continuously
  (`npm run worker`, 1–3 minute alerts) — see `docs/DEPLOY_ORACLE.md`.
