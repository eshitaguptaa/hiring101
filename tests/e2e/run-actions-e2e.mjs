// npm run test:actions — simulates the GitHub Actions setup end to end on this machine:
// a local git repository stands in for your private data repo, the real radar runs several times (one process per
// "15-minute" run, like GitHub does), and the dashboard on "your PC" syncs edits in between.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "h101-actions-"));
const remote = path.join(dir, "hiring101-data.git");
execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
const mockLog = path.join(dir, "mock.jsonl");
const key = crypto.randomBytes(32).toString("base64url");
const base = { ...process.env, DATA_REPO_URL: remote, DATA_KEY: key, TELEGRAM_BOT_TOKEN: "1:fake", TELEGRAM_CHAT_ID: "4242", GEMINI_API_KEY: "fake",
  GEMINI_FIT_MODEL: "", GEMINI_ATS_MODEL: "", HEALTHCHECK_URL: "https://hc-ping.com/e2e", MOCK_LOG: mockLog, DISCOVERY_PER_TICK: "0" };
const radarEnv = { ...base, DATABASE_PATH: path.join(dir, "radar", "hiring101.db"), DATA_REPO_DIR: path.join(dir, "radar", "repo"), QUIET_LOGS: "1" };
const pcEnv = { ...base, DATABASE_PATH: path.join(dir, "pc", "hiring101.db"), DATA_REPO_DIR: path.join(dir, "pc", "repo") };
const node = (args, env) => spawnSync(process.execPath, args, { env, encoding: "utf8" });
const pcEval = (code) => { const r = node(["--import", "tsx", "-e", code], pcEnv); if (r.status) throw new Error(r.stderr); return r.stdout.trim(); };
const pcSync = () => { const r = node(["--import", "tsx", "scripts/sync.ts"], pcEnv); if (r.status) throw new Error(r.stderr || r.stdout); };
const outputs = [];
function radar(phase, updates = []) {
  const r = node(["--import", "tsx", "--import", "./tests/e2e/mock-internet.mjs", "scripts/actions-run.ts"], { ...radarEnv, MOCK_PHASE: phase, MOCK_UPDATES: JSON.stringify(updates) });
  outputs.push(r.stdout + r.stderr);
  console.log(`  radar run (${phase}) │ ${(r.stdout.trim().split("\n").find((l) => l.startsWith("radar run")) || r.stderr.trim()).slice(0, 150)}`);
  if (r.status) throw new Error(r.stderr || r.stdout);
}
const events = () => fs.existsSync(mockLog) ? fs.readFileSync(mockLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const tg = (method, re) => events().filter((e) => e.kind === "telegram" && e.method === method && re.test(e.body?.text || ""));

console.log("1. Your PC adds a company and uploads (the data repository is still empty)");
pcEval(`const {getDb}=require("./src/lib/db");const {addCompany}=require("./src/lib/seed");getDb();addCompany({name:"Acme",ats:"greenhouse",slug:"acme"},{isContact:true,source:"manual"});`);
pcSync();

console.log("2. Radar runs on the timer");
radar("base");                 // first look: existing jobs recorded, no alerts
radar("new");                  // a new-grad posting appears → alert

console.log("3. On your PC: sync, dismiss the senior role, add a manual application, sync");
pcSync();
const ids = JSON.parse(pcEval(`const {getDb}=require("./src/lib/db");const d=getDb();
  const s=d.prepare("SELECT id FROM jobs WHERE title LIKE 'Senior%'").get();const n=d.prepare("SELECT id FROM jobs WHERE title LIKE '%New Grad%'").get();
  d.prepare("UPDATE jobs SET status='dismissed', dismiss_reason='Too senior' WHERE id=?").run(s.id);
  require("./src/lib/pipeline").createApplication({company:"Zeta",role:"SDE 1",stage:"applied"});
  console.log(JSON.stringify({senior:s.id,newgrad:n.id}));`));
pcSync();

console.log("4. You tap ➕ Pipeline on the alert in Telegram; the next run picks it up");
radar("new", [{ update_id: 7, callback_query: { id: "cb1", data: `add:${ids.newgrad}`, message: { message_id: 101, chat: { id: 4242 } } } }]);

console.log("5. The company takes the posting down (two runs in a row confirm it)");
radar("gone");
radar("gone");

console.log("6. Your PC syncs again");
pcSync();
const pc = JSON.parse(pcEval(`const {getDb}=require("./src/lib/db");const d=getDb();console.log(JSON.stringify({
  apps:d.prepare("SELECT company FROM applications ORDER BY company").all().map(r=>r.company),
  senior:d.prepare("SELECT status FROM jobs WHERE id=?").get(${ids.senior}).status,
  closed:!!d.prepare("SELECT closed_at FROM jobs WHERE id=?").get(${ids.newgrad}).closed_at}))`));

const stateFile = fs.readFileSync(path.join(dir, "radar", "repo", "state.enc"));
const commits = execFileSync("git", ["-C", remote, "rev-list", "--count", "main"], { encoding: "utf8" }).trim();
const wrongKey = node(["--import", "tsx", "-e", `require("./src/lib/sync").decryptBuffer(require("fs").readFileSync(${JSON.stringify(path.join(dir, "radar", "repo", "state.enc"))}),"x".repeat(40))`], pcEnv);
const alerts = tg("sendMessage", /New Grad 2027/).filter((e) => e.body?.disable_notification === false);
const logs = outputs.join("\n");
const checks = [
  ["First run alerts nothing (existing jobs are only recorded)", alerts.length <= 1, ""],
  ["New posting alerted exactly once across 5 runs", alerts.length === 1, `${alerts.length} alert(s)`],
  ["Alert rings", alerts[0]?.body?.disable_notification === false, ""],
  ["Gemini fit added to the alert", tg("editMessageText", /Fit 81\/100/).length > 0, ""],
  ["Telegram tap added the job to Pipeline", pc.apps.includes("Acme"), JSON.stringify(pc.apps)],
  ["Tap confirmed with a silent message", tg("sendMessage", /Added Acme/).some((e) => e.body?.disable_notification === true), ""],
  ["Application added on PC survived radar runs", pc.apps.includes("Zeta"), ""],
  ["Dismissal made on PC survived radar runs", pc.senior === "dismissed", pc.senior],
  ["Closed posting: alert edited to 'Posting closed'", tg("editMessageText", /Posting closed/).length > 0, ""],
  ["Closed state reached the PC", pc.closed, ""],
  ["Data repository keeps a single commit", commits === "1", `${commits} commit(s)`],
  ["Stored data is encrypted (no readable names)", !stateFile.includes("Acme") && !stateFile.includes("SQLite format"), `${(stateFile.length / 1024).toFixed(0)} KB`],
  ["Wrong key cannot open the data", wrongKey.status !== 0 && /DATA_KEY is different/.test(wrongKey.stderr), ""],
  ["Public run log shows counts only", !/Acme|New Grad|Senior|4242/.test(logs), ""],
  ["Watchdog pinged", events().some((e) => e.kind === "watchdog"), ""],
];
let failed = 0;
for (const [name, ok, extra] of checks) { if (!ok) failed++; console.log(`${ok ? "✔" : "✘"} ${name} ${extra}`); }
if (failed) console.log(`\nKept for inspection: ${dir}`); else fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
