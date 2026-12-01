import { getDb } from "@/lib/db";
import { getJob, sourceHealth, todayCounts } from "@/lib/jobs";
import { answerCallback, esc, getChatId, getUpdates, sendMessage, setChatId } from "@/lib/telegram";
import { getSetting, setSetting } from "@/lib/settings";
import { createApplicationFromJob } from "@/lib/pipeline";
import { quotaLeft } from "@/lib/gemini";
import { timeAgo } from "@/lib/text";
import { log } from "./log";

/** Timer mode: reads whatever taps and commands arrived since the last run, then returns. */
export async function processPendingUpdates() {
  let offset = getSetting<number>("telegram_offset", 0);
  for (let round = 0; round < 5; round++) {
    const updates = await getUpdates(offset, 0);
    if (!updates.length) return;
    for (const u of updates) {
      offset = u.update_id + 1;
      setSetting("telegram_offset", offset);
      await handle(u).catch((e) => log(`bot: ${(e as Error).message}`));
    }
  }
}

/** Long-polls Telegram for button taps and commands. Only your own chat is obeyed. */
export async function runTelegramBot() {
  let offset = getSetting<number>("telegram_offset", 0);
  for (;;) {
    try {
      const updates = await getUpdates(offset);
      for (const u of updates) {
        offset = u.update_id + 1;
        setSetting("telegram_offset", offset);
        await handle(u).catch((e) => log(`bot: ${(e as Error).message}`));
      }
    } catch (e) {
      const msg = (e as Error).message;
      // 409 = the same bot token is polled by another copy of the app (e.g. her PC and the VM at once): say so plainly.
      log(/409|conflict/i.test(msg) ? "telegram poll: another copy of Hiring101 is using this bot token — stop it (only one worker may run)" : `telegram poll: ${msg}`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

export async function handle(u: Awaited<ReturnType<typeof getUpdates>>[number]) {
  const chatId = String(u.message?.chat.id ?? u.callback_query?.message?.chat.id ?? "");
  if (!chatId) return;
  const owner = getChatId();

  if (u.message?.text?.startsWith("/start")) {
    if (!owner) {
      setChatId(chatId);
      await sendMessage("👋 <b>Hiring101 is linked to this chat.</b>\nEvery new job match will ring here. Send /status any time.", undefined, chatId);
      log(`Telegram linked to chat ${chatId}`);
    } else if (owner !== chatId) {
      await sendMessage("This Hiring101 bot is already linked to another chat.", undefined, chatId);
    } else {
      await sendMessage("✅ Already linked. Send /status to see the Radar.", undefined, chatId);
    }
    return;
  }
  if (owner !== chatId) return; // ignore strangers

  if (u.message?.text?.startsWith("/status")) {
    const h = sourceHealth();
    const t = todayCounts();
    await sendMessage([
      "📡 <b>Radar status</b>",
      `Worker heartbeat: ${timeAgo(h.workerHeartbeat)}`,
      `Sources: ${h.ok} healthy · ${h.erroring} erroring · ${h.nonIndia} no India roles`,
      `Today: ${t.newJobs} new postings · ${t.matches} matches · ${t.alerts} alerts`,
      `Gemini fit calls left today: ${quotaLeft("fit")}`,
      h.contactsDown.length ? `⚠️ Contact feeds down: ${esc(h.contactsDown.join(", "))}` : "",
    ].filter(Boolean).join("\n"));
    return;
  }

  const cb = u.callback_query;
  if (!cb?.data) return;
  const late = process.env.HIRING101_MODE === "actions";
  const confirm = async (text: string) => { await answerCallback(cb.id, text); if (late) await sendMessage(`✓ ${esc(text)}`, undefined, chatId, { silent: true }).catch(() => {}); };
  const [action, idStr] = cb.data.split(":");
  const id = Number(idStr);
  const db = getDb();
  if (action === "add") {
    const job = getJob(id);
    if (!job) return confirm("Job not found");
    createApplicationFromJob(job);
    await confirm(`Added ${job.company} — ${job.title} to Pipeline (Saved)`);
  } else if (action === "mute") {
    db.prepare("UPDATE companies SET muted = 1 WHERE id = ?").run(id);
    const c = db.prepare("SELECT name FROM companies WHERE id = ?").get(id) as { name: string } | undefined;
    await confirm(`Muted ${c?.name || "company"} — unmute in Sources`);
  } else if (action === "dis") {
    db.prepare("UPDATE jobs SET status = 'dismissed', dismiss_reason = COALESCE(dismiss_reason, 'from Telegram') WHERE id = ?").run(id);
    await confirm("Dismissed");
  }
}
