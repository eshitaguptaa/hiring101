// Preloaded into the real worker process: replaces the internet with a scripted one.
// A new fresher posting appears on "Acme"'s Greenhouse board 15 s after start.
import fs from "node:fs";
const LOG = process.env.MOCK_LOG || "/tmp/h101-mock.jsonl";
const start = Date.now();
const rec = (o) => fs.appendFileSync(LOG, JSON.stringify({ t: Date.now() - start, ...o }) + "\n");
const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
let tgId = 100;
let updatesServed = false;

globalThis.fetch = async (input, init = {}) => {
  const url = String(input instanceof Request ? input.url : input);
  const body = init.body ? (() => { try { return JSON.parse(init.body); } catch { return init.body; } })() : undefined;
  const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

  if (url.includes("boards-api.greenhouse.io/v1/boards/acme/")) {
    const jobs = [{ id: 1, title: "Senior Software Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/1", first_published: iso(3000), location: { name: "Bengaluru, India" }, content: "6+ years" }];
    const age = Date.now() - start;
    const closeAfter = Number(process.env.MOCK_CLOSE_AFTER_MS || 1e12); // the new-grad posting is taken down after this long
    const phase = process.env.MOCK_PHASE; // timer-mode tests: base (old job only) → new (new-grad job appears) → gone (taken down)
    const show = phase ? phase === "new" : age > Number(process.env.MOCK_NEW_JOB_AFTER_MS || 15000) && age < closeAfter;
    if (show) jobs.push({ id: 2, title: "Software Engineer - New Grad 2027", absolute_url: "https://boards.greenhouse.io/acme/jobs/2",
      first_published: iso(1), location: { name: "Bengaluru, India" }, departments: [{ name: "Payments" }],
      content: "&lt;p&gt;Hiring 2026 &amp;amp; 2027 batch. Java, SQL, REST APIs. Kafka is a plus.&lt;/p&gt;" });
    rec({ kind: "board", n: jobs.length });
    return reply({ jobs });
  }
  if (url.includes("api.telegram.org")) {
    const method = url.split("/").pop();
    if (method === "getUpdates") {
      await new Promise((r) => setTimeout(r, 1000));
      if (process.env.MOCK_UPDATES !== undefined) { // timer mode: serve these once, then nothing
        const ups = updatesServed ? [] : JSON.parse(process.env.MOCK_UPDATES || "[]");
        updatesServed = true;
        const off = body?.offset || 0;
        return reply({ ok: true, result: ups.filter((u) => u.update_id >= off) });
      }
      if (!updatesServed) { updatesServed = true; return reply({ ok: true, result: [{ update_id: 1, message: { message_id: 1, chat: { id: 4242 }, text: "/start" } }] }); }
      return reply({ ok: true, result: [] });
    }
    rec({ kind: "telegram", method, body });
    return reply({ ok: true, result: method === "sendMessage" ? { message_id: ++tgId } : true });
  }
  if (url.includes("generativelanguage.googleapis.com")) {
    if (url.includes("/models?")) return reply({ models: [{ name: "models/gemini-9.0-flash-lite", supportedGenerationMethods: ["generateContent"] }, { name: "models/gemini-9.0-flash", supportedGenerationMethods: ["generateContent"] }] });
    const prompt = body.contents[0].parts[0].text;
    const ids = [...prompt.matchAll(/### JOB (\d+)/g)].map((m) => Number(m[1]));
    rec({ kind: "gemini", url: url.split("/models/")[1], ids });
    const ans = ids.map((id) => ({ id, fit: 81, fresher_ok: true, min_years: 0, batch_years: [2026, 2027], must_have_skills: ["Java", "SQL", "REST APIs"], nice_to_have_skills: ["Kafka"], team: "Payments", reason: "New-grad role; Java + SQL match." }));
    return reply({ candidates: [{ content: { parts: [{ text: JSON.stringify(ans) }] } }] });
  }
  if (url.includes("hc-ping.com")) { rec({ kind: "watchdog" }); return new Response("OK"); }
  return new Response("not found", { status: 404 });
};
