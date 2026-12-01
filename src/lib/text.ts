const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", bull: "•", middot: "·", trade: "™", reg: "®", copy: "©",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

/** Turns job-board HTML (sometimes double-escaped) into readable plain text. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  let s = html;
  // Greenhouse returns escaped HTML (&lt;p&gt;...) — decode once first if it looks escaped.
  if (/&lt;\/?[a-z]/i.test(s) && !/<\/?[a-z]/i.test(s)) s = decodeEntities(s);
  s = s
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "\n• ")
    .replace(/<\s*\/\s*(p|div|h[1-6]|ul|ol|li|tr|section)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  s = decodeEntities(s);
  return s
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "") // zero-width characters (Microsoft, Workday) break word matching
    .replace(/\s*·\s*/g, "\n• ")                  // "· item · item" bullets on one line
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/\b(r|req|jr)[-_ ]?\d{4,}\b/g, " ")
    .replace(/[^a-z0-9+#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Regex that matches a keyword as a whole token (handles c++, .net, node.js). */
export function keywordRegex(kw: string): RegExp {
  const k = kw.trim().toLowerCase();
  const pre = /^[a-z0-9]/.test(k) ? "(?<![a-z0-9])" : "";
  const post = /[a-z0-9]$/.test(k) ? "(?![a-z0-9])" : "";
  return new RegExp(pre + escapeRegex(k).replace(/\\ /g, "[\\s-]+").replace(/ /g, "[\\s-]+") + post, "i");
}

export function timeAgo(ts: number | null | undefined, ref = Date.now()): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.round((ref - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr${h > 1 ? "s" : ""} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d > 1 ? "s" : ""} ago`;
}

export function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

// Parts of a posting that say nothing about the job's requirements.
const BOILERPLATE = /equal opportunity|equal employment|accommodation|our inclusive culture|benefits?\/perks|benefits (?:and|&) perks|what we offer|perks|about (?:us|the company|groww|amazon|microsoft)|our (?:vision|values|mission|culture)|diverse experiences|privacy notice|disclaimer|recruitment fraud|work\/life balance|mentorship & career growth|inclusive team culture|why join/i;
const REQUIREMENT_HEAD = /qualif|requirement|eligib|experience|must|you have|you(?:'ll)? need|who you are|looking for|candidate profile|skills|what you bring|education/i;

/**
 * A version of the posting that fits in `max` characters with the requirements kept whole:
 * qualification / eligibility sections first, then the role, and company boilerplate (EEO, perks, "about us") dropped.
 */
export function requirementsFirst(desc: string, max = 6000): string {
  const text = (desc || "").trim();
  if (text.length <= max) return text;
  // Split into sections at short heading-like lines.
  const sections: { head: string; body: string[] }[] = [{ head: "", body: [] }];
  for (const line of text.split("\n")) {
    const l = line.trim();
    const heading = l.length > 0 && l.length <= 70 && !/[.!?]$/.test(l) && !/^[•\-*\d]/.test(l) && /^[A-Z#]/.test(l);
    if (heading) sections.push({ head: l, body: [] });
    else sections[sections.length - 1].body.push(line);
  }
  const block = (s: { head: string; body: string[] }) => [s.head, ...s.body].filter((x) => x !== "").join("\n").trim();
  const req = sections.filter((s) => REQUIREMENT_HEAD.test(s.head) && !BOILERPLATE.test(s.head));
  const rest = sections.filter((s) => !req.includes(s) && !BOILERPLATE.test(s.head));
  let out = "";
  for (const s of [...req, ...rest]) {
    const b = block(s);
    if (!b) continue;
    if (out.length + b.length + 2 > max) { out += "\n\n" + b.slice(0, Math.max(0, max - out.length - 2)); break; }
    out += (out ? "\n\n" : "") + b;
  }
  return out.trim();
}
