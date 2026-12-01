import fs from "node:fs";
// Load .env for the worker (Next.js loads it automatically for the web app).
for (const f of [".env.local", ".env"]) {
  if (fs.existsSync(f)) {
    try { process.loadEnvFile(f); } catch { /* ignore malformed */ }
  }
}
