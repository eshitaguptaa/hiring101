# Deploy Hiring101 on Oracle Cloud Always Free (with a watchdog)

Time: about 30–45 minutes. Cost: ₹0 within Oracle's Always Free limits (currently 2 Arm OCPUs + 12 GB RAM, which is plenty).

## 1. Create the Oracle account
1. Sign up at **cloud.oracle.com** → *Free Tier*. A card is needed for verification only.
2. **Home region:** pick **India South (Hyderabad)** or **India West (Mumbai)**. It can't be changed later, and Always Free Arm capacity varies by region.

## 2. Create the VM
1. *Compute → Instances → Create instance*.
2. **Image:** Canonical Ubuntu 24.04. **Shape:** *Ampere → VM.Standard.A1.Flex*, **2 OCPU, 12 GB**. Keep it within the Always Free limit.
3. **Networking:** keep the default VCN, *Assign a public IPv4 address* = yes.
4. **SSH keys:** *Generate a key pair* and download both keys (or paste your own public key).
5. Create. If you see **"Out of capacity"**, try another availability domain or retry later. This is common with Oracle free Arm VMs.

## 3. Open ports 80 and 443
1. Instance → *Subnet* → *Default Security List* → *Add Ingress Rules*: source `0.0.0.0/0`, TCP, destination ports `80,443`.
2. Ubuntu images on Oracle also have their own firewall. After you SSH in (next step), run:
   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```

## 4. Install Docker
From Windows PowerShell:
```powershell
ssh -i C:\path\to\ssh-key.key ubuntu@YOUR_VM_IP
```
On the VM:
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu && exit   # log out and SSH back in
```

## 5. Copy Hiring101 to the VM
From Windows PowerShell (in `D:\Applications`):
```powershell
scp -i C:\path\to\ssh-key.key -r Hiring101 ubuntu@YOUR_VM_IP:~/hiring101
```
(Don't copy `node_modules` or `.next` if they exist. Docker builds everything itself.)

## 6. Configure
```bash
cd ~/hiring101
cp .env.example .env
nano .env
```
Fill in:
- `DASHBOARD_USER` and `DASHBOARD_PASSWORD_HASH`: the app has no login page, so Caddy asks for a username and password (your browser's own prompt). Pick a username, then make the hash with
  `docker run --rm caddy:2 caddy hash-password --plaintext 'a-long-password'` and paste the line it prints. In `.env`, write every `$` in the hash as `$$`.
- `DOMAIN` and `APP_URL`: the easiest free HTTPS is **sslip.io**. If your IP is `129.154.10.20`, use `DOMAIN=129-154-10-20.sslip.io` and `APP_URL=https://129-154-10-20.sslip.io`. You can also point a subdomain you own at the VM's IP (an A record) and use that instead.
- `TELEGRAM_BOT_TOKEN`: in Telegram, message **@BotFather** → `/newbot` → copy the token.
- `GEMINI_API_KEY`: from **aistudio.google.com/apikey**.
- `HEALTHCHECK_URL`: see step 8.

## 7. Start it
```bash
docker compose up -d --build
docker compose logs -f worker      # watch the Radar; Ctrl+C to stop watching
```
Then:
1. Open your bot in Telegram and send **/start**. You'll get "Hiring101 is linked to this chat".
2. In Telegram, open the bot chat → *Notifications* → choose a distinct sound, so job alerts stand out.
3. Open `APP_URL`, sign in, upload your resume (ATS Check) and fill in Settings.
4. Settings → *Send test alert*. Your phone should ring.

5. Run the live self-check and fix anything marked FAIL:
   ```bash
   docker compose exec worker npm run doctor
   ```

The first poll of each board is a **baseline**: existing jobs appear in the feed but don't alert. From then on, every new match rings.

## 8. Watchdog (so you know if the Radar stops)
1. Sign up at **healthchecks.io** (free). *Add Check* → **Period 1 minute, Grace 10 minutes**.
2. *Integrations* → **Telegram** → follow the steps to link your Telegram.
3. Copy the check's ping URL into `HEALTHCHECK_URL` in `.env`, then run `docker compose up -d`.

The worker pings every minute, but only while it is actually reaching job boards. If the VM dies, Oracle stops it, Docker crashes, or the network drops, healthchecks.io messages you on Telegram within about 10 minutes.

## 9. Keep Oracle from reclaiming the VM
Oracle can stop Always Free VMs it considers **idle** (low CPU, network and memory over 7 days). The Radar is light, so it could be flagged.
- **Best fix:** upgrade the account to **Pay As You Go** (*Billing → Upgrade*). Idle reclamation targets Always Free-only accounts. You still pay nothing if you stay within Always Free shapes. Set a *Budget* alert at ₹100 so you hear about any charge.
- Either way, the watchdog in step 8 tells you if it happens. Then start the instance again from the Oracle console.

## Everyday commands
```bash
cd ~/hiring101
docker compose logs -f worker           # live Radar log
docker compose restart worker           # after editing .env
docker compose exec worker npm run doctor   # live self-check
docker compose up -d --build            # after updating the code
docker compose exec worker sqlite3 /app/storage/hiring101.db ".backup /app/storage/backup-$(date +%F).db"   # safe backup
```
All your data (jobs, pipeline, settings, resume text) is in `~/hiring101/storage/hiring101.db`.
