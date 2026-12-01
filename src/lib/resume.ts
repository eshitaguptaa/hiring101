import { extractText, getDocumentProxy } from "unpdf";
import { getDb, parseJson } from "./db";
import { analyzeResumeText, extractSkills, type ParseReport } from "./ats";
import { setSetting } from "./settings";

export type StoredResume = { file_name: string; text: string; parse: ParseReport; uploaded_at: number };

/** Extracts text the way an ATS parser would (no OCR, no layout reconstruction). */
export async function parsePdf(buf: Uint8Array): Promise<{ text: string; pages: number }> {
  const pdf = await getDocumentProxy(buf);
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  return { text: text.join("\n").replace(/\r/g, ""), pages: totalPages };
}

export async function saveResume(fileName: string, buf: Uint8Array): Promise<StoredResume> {
  const { text, pages } = await parsePdf(buf);
  const parse = analyzeResumeText(text, pages);
  const at = Date.now();
  getDb()
    .prepare(`INSERT INTO resume(id, file_name, text, parse_report, uploaded_at) VALUES(1, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET file_name = excluded.file_name, text = excluded.text, parse_report = excluded.parse_report, uploaded_at = excluded.uploaded_at`)
    .run(fileName, text, JSON.stringify(parse), at);
  setSetting("resume_skills", extractSkills(text));
  return { file_name: fileName, text, parse, uploaded_at: at };
}

export function getResume(): StoredResume | null {
  const r = getDb().prepare("SELECT * FROM resume WHERE id = 1").get() as { file_name: string; text: string; parse_report: string; uploaded_at: number } | undefined;
  if (!r) return null;
  return { file_name: r.file_name, text: r.text, uploaded_at: r.uploaded_at, parse: parseJson<ParseReport>(r.parse_report, { score: 0, chars: 0, checks: [] }) };
}
