/** Single-user password gate. Cookie = HMAC(APP_PASSWORD). Works in Proxy (Web Crypto). */
export const COOKIE = "h101_session";

export async function sessionToken(password: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(password), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode("hiring101-session-v1"));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function authEnabled() {
  return !!process.env.APP_PASSWORD;
}
