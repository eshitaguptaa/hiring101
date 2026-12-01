// npm run test:e2e — starts the REAL worker against a simulated internet and checks that a new
// posting becomes a ringing Telegram alert (then gets its Gemini fit score) within seconds.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "h101-e2e-"));
const db = path.join(dir, "e2e.db");
const log = path.join(dir, "mock.jsonl");
const env = { ...process.env, DATABASE_PATH: db, MOCK_LOG: log, TELEGRAM_BOT_TOKEN: "1:fake", TELEGRAM_CHAT_ID: "", GEMINI_API_KEY: "fake",
  GEMINI_FIT_MODEL: "", GEMINI_ATS_MODEL: "", HEALTHCHECK_URL: "https://hc-ping.com/e2e", CADENCE_CONTACT_SEC: "3", MOCK_NEW_JOB_AFTER_MS: "8000", MOCK_CLOSE_AFTER_MS: "14000" };

execFileSync(process.execPath, ["--import", "tsx", "-e",
  `const {getDb}=require("./src/lib/db");const {addCompany}=require("./src/lib/seed");getDb();addCompany({name:"Acme",ats:"greenhouse",slug:"acme"},{isContact:true});`],
  { env, stdio: "inherit" });

console.log("Starting the real Radar worker against a simulated internet (25 s)…");
const w = spawn(process.execPath, ["--import", "tsx", "--import", "./tests/e2e/mock-internet.mjs", "src/worker/index.ts"], { env });
w.stdout.on("data", (d) => process.stdout.write("  worker │ " + d));
await new Promise((r) => setTimeout(r, 25_000));
w.kill();

const ev = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const alert = ev.find((e) => e.kind === "telegram" && e.method === "sendMessage" && /New Grad 2027/.test(e.body?.text || ""));
const edit = ev.find((e) => e.kind === "telegram" && e.method === "editMessageText" && /Fit 81\/100/.test(e.body?.text || ""));
const closedEdit = ev.find((e) => e.kind === "telegram" && e.method === "editMessageText" && /Posting closed/.test(e.body?.text || ""));
const watchdog = ev.some((e) => e.kind === "watchdog");
const alerts = ev.filter((e) => e.kind === "telegram" && e.method === "sendMessage" && /New Grad 2027/.test(e.body?.text || "")).length;
const checks = [
  ["New posting alerted", !!alert, alert ? `${((alert.t - 8000) / 1000).toFixed(1)} s after it went live` : "no alert"],
  ["Alert rings (sound on)", alert?.body?.disable_notification === false, ""],
  ["Exactly one alert", alerts === 1, `${alerts} sent`],
  ["Senior role not alerted", !ev.some((e) => e.kind === "telegram" && /Senior Software Engineer/.test(e.body?.text || "")), ""],
  ["Gemini fit added to the same alert", !!edit, edit ? `${((edit.t - alert.t) / 1000).toFixed(1)} s after the alert` : "no edit"],
  ["Closed posting: alert edited to 'Posting closed'", !!closedEdit, closedEdit ? `${((closedEdit.t - 14000) / 1000).toFixed(1)} s after the board removed it` : "no edit"],
  ["Closed posting: buttons removed", Array.isArray(closedEdit?.body?.reply_markup?.inline_keyboard) && closedEdit.body.reply_markup.inline_keyboard.length === 0, ""],
  ["Watchdog pinged", watchdog, ""],
];
let failed = 0;
for (const [name, ok, extra] of checks) { if (!ok) failed++; console.log(`${ok ? "✔" : "✘"} ${name} ${extra}`); }
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
