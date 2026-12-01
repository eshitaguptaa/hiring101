/**
 * npm run doctor — live self-check of everything Hiring101 depends on.
 * Sends one Telegram test alert and makes one Gemini call. Exit code 1 if anything fails.
 */
import "../src/worker/env";
import { runDoctor, type Check } from "../src/lib/doctor";
import { seedFromFile } from "../src/lib/seed";

const ICON = { pass: "\x1b[32m✔ PASS\x1b[0m", warn: "\x1b[33m! WARN\x1b[0m", fail: "\x1b[31m✘ FAIL\x1b[0m" };

async function main() {
  console.log("\nHiring101 self-check — running live checks (≈20 s)…\n");
  seedFromFile();
  let area = "";
  const results = await runDoctor({
    sendTelegram: !process.argv.includes("--no-telegram"),
    callGemini: !process.argv.includes("--no-gemini"),
    log: (c: Check) => {
      if (c.area !== area) { area = c.area; console.log(`\n${c.area}`); }
      console.log(`  ${ICON[c.status]}  ${c.name}: ${c.detail}`);
    },
  });
  const fails = results.filter((r) => r.status === "fail").length;
  const warns = results.filter((r) => r.status === "warn").length;
  console.log(`\n${fails ? "\x1b[31m" : "\x1b[32m"}${results.length - fails - warns} passed · ${warns} warnings · ${fails} failed\x1b[0m\n`);
  process.exit(fails ? 1 : 0);
}
void main();
