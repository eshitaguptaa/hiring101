import { getSetting, setSetting } from "./settings";

/** Telegram Bot API helpers. Every alert is sent with sound (disable_notification: false). */

const token = () => process.env.TELEGRAM_BOT_TOKEN || "";
export const telegramConfigured = () => !!token();

export function getChatId(): string | null {
  return process.env.TELEGRAM_CHAT_ID || getSetting<string | null>("telegram_chat_id", null);
}
export function setChatId(id: string) {
  setSetting("telegram_chat_id", id);
}

type Button = { text: string; url?: string; callback_data?: string };
export type Keyboard = Button[][];

async function call<T>(method: string, body: Record<string, unknown>, timeoutMs = 15000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = (await res.json()) as { ok: boolean; result: T; description?: string; parameters?: { retry_after?: number } };
    if (!data.ok) {
      if (data.parameters?.retry_after) {
        await new Promise((r) => setTimeout(r, (data.parameters!.retry_after! + 1) * 1000));
        return call<T>(method, body, timeoutMs);
      }
      throw new Error(`Telegram ${method}: ${data.description}`);
    }
    return data.result;
  } finally {
    clearTimeout(t);
  }
}

export function esc(s: string | null | undefined): string {
  return (s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Telegram rejects messages over 4096 characters; cut at a line break so the HTML stays valid. */
export function capText(t: string, max = 3900): string {
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf("\n"), 1000)) + "\n…";
}

/** Used only if Telegram refuses our HTML: drop the tags so the alert still rings instead of failing forever. */
export function stripHtml(t: string): string {
  return t.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
const isParseError = (e: unknown) => /can't parse entities|unsupported start tag|can't find end/i.test((e as Error).message || "");

export async function sendMessage(text: string, keyboard?: Keyboard, chatId = getChatId(), opts: { silent?: boolean } = {}): Promise<number | null> {
  if (!telegramConfigured() || !chatId) return null;
  const body = {
    chat_id: chatId,
    disable_notification: !!opts.silent, // job alerts always ring; only confirmations are silent
    link_preview_options: { is_disabled: true },
    ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
  };
  try {
    return (await call<{ message_id: number }>("sendMessage", { ...body, text: capText(text), parse_mode: "HTML" })).message_id;
  } catch (e) {
    if (!isParseError(e)) throw e;
    return (await call<{ message_id: number }>("sendMessage", { ...body, text: stripHtml(capText(text)) })).message_id;
  }
}

export async function editMessage(messageId: number, text: string, keyboard?: Keyboard, chatId = getChatId()) {
  if (!telegramConfigured() || !chatId) return;
  try {
    await call("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: capText(text),
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    });
  } catch (e) {
    if (!String((e as Error).message).includes("not modified")) throw e;
  }
}

/** Shows the little pop-up after a button tap. Telegram only allows this for a short time after the tap, so a
 *  late answer (radar running on a 15-minute timer) is ignored; the action itself has already been done. */
export async function answerCallback(id: string, text: string) {
  try { await call("answerCallbackQuery", { callback_query_id: id, text }); } catch { /* too old — fine */ }
}

export type Update = {
  update_id: number;
  message?: { message_id: number; chat: { id: number }; text?: string; from?: { first_name?: string } };
  callback_query?: { id: string; data?: string; message?: { message_id: number; chat: { id: number } } };
};

export async function getUpdates(offset: number, waitSec = 25): Promise<Update[]> {
  return call<Update[]>("getUpdates", { offset, timeout: waitSec, allowed_updates: ["message", "callback_query"] }, (waitSec + 10) * 1000);
}
