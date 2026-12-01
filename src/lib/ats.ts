import { keywordRegex } from "./text";
import type { Profile } from "./settings";
import type { Dealbreaker } from "./rules";

/**
 * ATS Check — deterministic scoring that mirrors what applicant tracking
 * systems actually do: (1) can they parse your PDF, (2) do your keywords
 * match the posting's requirements, (3) do you pass the knock-out filters.
 * Gemini is only used for the optional "where to add it" suggestions.
 */

/** Canonical skill → synonyms. Used for JD skill extraction (when Gemini is unavailable) and matching. */
export const SKILLS: Record<string, string[]> = {
  "Java": ["java", "core java", "java 8", "java 11", "java 17", "j2ee"],
  "Python": ["python", "python3"],
  "C++": ["c++", "cpp"],
  "C": ["c programming", "c language", "ansi c"],
  "C#": ["c#", "csharp", ".net"],
  "Go": ["golang", "go lang"],
  "JavaScript": ["javascript", "js", "es6", "ecmascript"],
  "TypeScript": ["typescript", "ts"],
  "Kotlin": ["kotlin"],
  "Swift": ["swiftui", "swift programming", "swift/ios", "swift ui"],
  "Rust": ["rust"],
  "Scala": ["scala"],
  "SQL": ["sql", "mysql", "postgresql", "postgres", "oracle sql", "pl/sql", "sql server", "sqlite"],
  "NoSQL": ["nosql", "mongodb", "dynamodb", "cassandra", "cosmos db", "couchbase"],
  "MongoDB": ["mongodb", "mongo"],
  "PostgreSQL": ["postgresql", "postgres"],
  "Redis": ["redis"],
  "React": ["react", "react.js", "reactjs"],
  "Next.js": ["next.js", "nextjs"],
  "Angular": ["angular", "angularjs"],
  "Vue": ["vue", "vue.js", "vuejs"],
  "Node.js": ["node.js", "nodejs", "node"],
  "Express": ["express.js", "expressjs"],
  "Spring Boot": ["spring boot", "springboot", "spring framework", "spring mvc"],
  "Django": ["django"],
  "Flask": ["flask"],
  "FastAPI": ["fastapi"],
  "HTML/CSS": ["html", "css", "html5", "css3", "tailwind"],
  "REST APIs": ["restful", "rest api", "rest apis", "rest services", "web services", "api development"],
  "GraphQL": ["graphql"],
  "gRPC": ["grpc"],
  "Microservices": ["microservices", "micro-services", "microservice architecture"],
  "Data Structures & Algorithms": ["data structures", "algorithms", "dsa", "problem solving"],
  "OOP": ["oop", "object oriented", "object-oriented", "oops"],
  "System Design": ["system design", "distributed systems", "scalable systems", "low level design", "high level design", "lld", "hld"],
  "Operating Systems": ["operating systems", "os concepts", "multithreading", "concurrency"],
  "Computer Networks": ["computer networks", "networking", "tcp/ip", "http"],
  "DBMS": ["dbms", "database management", "database design"],
  "AWS": ["aws", "amazon web services", "ec2", "s3", "lambda", "ses"],
  "Azure": ["azure"],
  "GCP": ["gcp", "google cloud"],
  "Docker": ["docker", "containers", "containerization"],
  "Kubernetes": ["kubernetes", "k8s", "aks", "eks", "gke"],
  "CI/CD": ["ci/cd", "cicd", "jenkins", "github actions", "gitlab ci", "continuous integration"],
  "Git": ["git", "github", "gitlab", "version control"],
  "Linux": ["linux", "unix", "shell scripting", "bash"],
  "Kafka": ["kafka"],
  "Spark": ["apache spark", "pyspark", "spark sql"],
  "Hadoop": ["hadoop"],
  "Airflow": ["airflow"],
  "Machine Learning": ["machine learning", "ml"],
  "Deep Learning": ["deep learning", "neural networks", "cnn", "rnn"],
  "NLP": ["nlp", "natural language processing"],
  "LLMs / GenAI": ["llm", "llms", "large language models", "genai", "generative ai", "gpt"],
  "RAG": ["rag", "retrieval augmented generation", "retrieval-augmented"],
  "PyTorch": ["pytorch"],
  "TensorFlow": ["tensorflow", "keras"],
  "scikit-learn": ["scikit-learn", "sklearn"],
  "Pandas/NumPy": ["pandas", "numpy"],
  "Computer Vision": ["computer vision", "opencv", "yolo", "image processing"],
  "Testing": ["unit testing", "junit", "pytest", "jest", "selenium", "test automation", "tdd"],
  "Agile": ["agile", "scrum"],
  "Security": ["cybersecurity", "cyber security", "application security", "owasp", "cryptography", "penetration testing"],
  "Blockchain": ["blockchain", "solidity", "ethereum", "web3"],
  "Android": ["android"],
  "iOS": ["ios"],
  "Flutter": ["flutter", "dart"],
};

/** Canonical names that are ordinary words/letters — only their synonyms count as matches. */
const CANON_AMBIGUOUS = new Set(["C", "Go", "Swift", "Spark", "Express", "Rust", "Testing", "Security", "Agile"]);

export function extractSkills(text: string): string[] {
  const t = ` ${text.toLowerCase()} `;
  return Object.entries(SKILLS)
    .filter(([canon, syns]) => [...(CANON_AMBIGUOUS.has(canon) ? [] : [canon]), ...syns].some((s) => keywordRegex(s).test(t)))
    .map(([canon]) => canon);
}

/** True if resume mentions the skill or any synonym. Works for Gemini keywords outside the dictionary too. */
export function resumeHasSkill(resumeText: string, skill: string): boolean {
  const t = resumeText.toLowerCase();
  const entry = Object.entries(SKILLS).find(([canon, syns]) => canon.toLowerCase() === skill.toLowerCase() || syns.includes(skill.toLowerCase()));
  const terms = entry ? [...(CANON_AMBIGUOUS.has(entry[0]) ? [] : [entry[0]]), ...entry[1]] : [skill];
  // also try parts of compound keywords like "REST APIs / JSON"
  const parts = skill.split(/\s*[/,]\s*|\s+or\s+/i).filter((p) => p.length > 1);
  return [...terms, ...(parts.length > 1 ? parts : [])].some((s) => keywordRegex(s).test(t));
}

/* ---------------------------- Parseability ---------------------------- */

export type ParseReport = {
  score: number; // 0-100
  chars: number;
  checks: { label: string; ok: boolean; detail: string }[];
};

export function analyzeResumeText(text: string, pages: number): ParseReport {
  const checks: ParseReport["checks"] = [];
  const add = (label: string, ok: boolean, detail: string) => checks.push({ label, ok, detail });
  const lower = text.toLowerCase();

  add("Text is extractable", text.length > 800, text.length > 800 ? `${text.length.toLocaleString()} characters read` : "Very little text found — is the PDF an image? ATS can't read images.");
  add("Email found", /[\w.+-]+@[\w-]+\.[\w.]+/.test(text), "Recruiters and ATS need a parseable email");
  add("Phone found", /(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/.test(text) || /\+?\d[\d\s-]{9,}\d/.test(text), "Use a plain number like +91 98765 43210");
  const sections = ["education", "experience", "projects", "skills"];
  const missingSections = sections.filter((s) => !new RegExp(`\\b${s}\\b`, "i").test(lower) && !(s === "experience" && /internships?/i.test(lower)));
  add("Standard section headings", missingSections.length === 0, missingSections.length ? `Missing/unusual: ${missingSections.join(", ")}` : "Education, Experience, Projects, Skills all detected");
  const ligatures = (text.match(/[ﬀ-ﬆ]/g) || []).length;
  const junk = (text.match(/[\u0000-\u0008\u000e-\u001f�]/g) || []).length;
  add("No broken characters", ligatures + junk === 0, ligatures + junk ? `${ligatures} ligature + ${junk} unreadable characters (add \\usepackage[T1]{fontenc} and \\input{glyphtounicode} \\pdfgentounicode=1 in LaTeX)` : "Clean text extraction");
  add("Single page (fresher)", pages <= 1, pages <= 1 ? "1 page" : `${pages} pages — freshers should keep to one page`);
  const icons = (text.match(/[-]/g) || []).length;
  add("No icon-font glyphs", icons === 0, icons ? `${icons} icon glyphs (FontAwesome) read as garbage — keep labels as plain text` : "No icon glyphs");
  const longLines = text.split("\n").filter((l) => l.length > 220).length;
  add("Reading order looks linear", longLines < 6, longLines < 6 ? "No multi-column mixing detected" : "Some lines merge columns — single-column layouts parse best");
  add("Graduation year present", /20(2[5-9])/.test(text), "ATS knock-out filters check your graduation year");

  const weights = [25, 10, 5, 15, 15, 5, 10, 10, 5];
  const score = Math.round(checks.reduce((s, c, i) => s + (c.ok ? weights[i] : 0), 0));
  return { score, chars: text.length, checks };
}

/* ------------------------------- Scoring ------------------------------- */

export type AtsResult = {
  score: number;
  verdict: "Pass" | "Borderline" | "Likely filtered";
  parse: number;
  mustCoverage: number;
  niceCoverage: number;
  mustMatched: string[];
  mustMissing: string[];
  niceMatched: string[];
  niceMissing: string[];
  blockers: string[];
  notes: string[];
};

export function scoreAts(args: {
  resumeText: string;
  parse: ParseReport | null;
  mustSkills: string[];
  niceSkills: string[];
  dealbreakers: Dealbreaker[];
  profile: Profile;
}): AtsResult {
  const { resumeText, parse, profile } = args;
  const dedupe = (a: string[]) => [...new Map(a.map((s) => [s.toLowerCase(), s])).values()];
  const must = dedupe(args.mustSkills);
  const nice = dedupe(args.niceSkills).filter((s) => !must.some((m) => m.toLowerCase() === s.toLowerCase()));
  const mustMatched = must.filter((s) => resumeHasSkill(resumeText, s));
  const mustMissing = must.filter((s) => !mustMatched.includes(s));
  const niceMatched = nice.filter((s) => resumeHasSkill(resumeText, s));
  const niceMissing = nice.filter((s) => !niceMatched.includes(s));
  const mustCoverage = must.length ? mustMatched.length / must.length : 1;
  const niceCoverage = nice.length ? niceMatched.length / nice.length : 1;
  const parseScore = parse?.score ?? 70;

  const score = Math.round(mustCoverage * 60 + niceCoverage * 20 + (parseScore / 100) * 20);
  const blockers = args.dealbreakers.filter((d) => d.blocking).map((d) => d.label);
  const notes: string[] = [];
  if (!resumeText.match(new RegExp(String(profile.batchYear)))) notes.push(`Add your graduation year (${profile.batchYear}) clearly — batch filters look for it.`);
  if (must.length === 0) notes.push("The posting lists no concrete skills, so the score leans on parseability.");

  let verdict: AtsResult["verdict"] = score >= 75 ? "Pass" : score >= 55 ? "Borderline" : "Likely filtered";
  if (blockers.length) verdict = "Likely filtered";
  return {
    score, verdict, parse: parseScore,
    mustCoverage: Math.round(mustCoverage * 100), niceCoverage: Math.round(niceCoverage * 100),
    mustMatched, mustMissing, niceMatched, niceMissing, blockers, notes,
  };
}

/** Splits a pasted JD into rough required/preferred sections for keyword extraction without AI. */
export function skillsFromJd(jd: string): { must: string[]; nice: string[] } {
  const idx = jd.search(/preferred|nice to have|good to have|bonus|plus points?/i);
  const required = idx > 0 ? jd.slice(0, idx) : jd;
  const preferred = idx > 0 ? jd.slice(idx) : "";
  const must = extractSkills(required);
  const nice = extractSkills(preferred).filter((s) => !must.includes(s));
  return { must, nice };
}
