import { describe, expect, it } from "vitest";
import {
  branchOnly, computePriority, evaluateJob, extractBatchYears, extractDealbreakers, extractMinExperience, isGhostPosting,
  isIndiaLocation, isNewGradPosting, titleCheck,
} from "../src/lib/rules";
import { DEFAULT_PROFILE } from "../src/lib/settings";
import { parseWorkdayPostedOn } from "../src/lib/adapters";
import { htmlToText, normalizeTitle } from "../src/lib/text";
import { analyzeResumeText, extractSkills, resumeHasSkill, scoreAts, skillsFromJd } from "../src/lib/ats";
import { slugVariants } from "../src/lib/seed";

const P = DEFAULT_PROFILE;

describe("location", () => {
  it("detects India in the formats real boards use", () => {
    expect(isIndiaLocation(["IN, TS, Hyderabad"])).toBe(true);           // Amazon
    expect(isIndiaLocation(["Bengaluru, KA, IN"])).toBe(true);           // Microsoft standardized
    expect(isIndiaLocation(["BENGALURU, KARNATAKA, India"])).toBe(true); // Oracle
    expect(isIndiaLocation(["Noida"])).toBe(true);                        // Workday
    expect(isIndiaLocation(["Gurgaon, Haryana"])).toBe(true);
    expect(isIndiaLocation(["London"])).toBe(false);
    expect(isIndiaLocation(["Indianapolis, IN, United States"])).toBe(false);
  });
});

describe("titles", () => {
  it("accepts entry-level tech titles", () => {
    for (const t of ["Software Engineer", "SDE I", "Software Development Engineer 1", "Graduate Engineer Trainee", "Associate Software Engineer",
      "Backend Developer", "Software Engineer - New Grad 2027", "Member of Technical Staff", "Data Engineer", "SDET"]) {
      expect(titleCheck(t, P).ok, t).toBe(true);
    }
  });
  it("rejects senior, levelled, non-tech and intern titles", () => {
    for (const t of ["Senior Software Engineer", "Software Development Engineer II, AB ESI", "Software Engineer 2", "Staff Engineer",
      "Principal Network Developer", "Engineering Manager", "Software Development Engineer 3", "Account Executive", "Software Engineering Intern",
      "Director, Deal Desk EMEA", "Sr. Analyst, External Reporting"]) {
      expect(titleCheck(t, P).ok, t).toBe(false);
    }
  });
});

describe("experience", () => {
  it("finds minimum years", () => {
    expect(extractMinExperience("- 3+ years of non-internship professional software development experience")).toBe(3);
    expect(extractMinExperience("Bachelor's Degree AND 4+ years technical engineering experience. Preferred: 3+ years technical engineering experience")).toBe(4); // preferred years don't count
    expect(extractMinExperience("Experience: 0-2 years. Freshers can apply.")).toBe(0);
    expect(extractMinExperience("We need 1-3 years of experience with Java")).toBe(1);
    expect(extractMinExperience("Great culture, apply now")).toBeNull();
    // the number on the line after the heading (tables), and phrasings without the word "experience"
    expect(extractMinExperience("Requirement Detail\nUnderwriting experience\nMore than 6 years underwriting bond issuers")).toBe(6);
    expect(extractMinExperience("You have managed a team of at least 5 individuals, over a period of at least 3 years.")).toBe(3);
    expect(extractMinExperience("Minimum 2 years in a product company.")).toBe(2);
    expect(extractMinExperience("We were founded more than 20 years ago. Freshers welcome.")).toBeNull();
  });
});

describe("batch", () => {
  it("extracts graduation years", () => {
    expect(extractBatchYears("Open to 2025 & 2026 batch graduates")).toEqual([2025, 2026]);
    expect(extractBatchYears("Eligibility: B.Tech graduating in 2027")).toEqual([2027]);
    expect(extractBatchYears("Class of 2026/2027")).toEqual([2026, 2027]);
    expect(extractBatchYears("Founded in 2021, we raised in 2024.")).toEqual([]);
  });
});

describe("dealbreakers", () => {
  it("flags CGPA, backlogs, bond and batch", () => {
    const text = "Minimum CGPA of 7.5. No active backlogs. Selected candidates sign a 2-year service agreement.";
    const d = extractDealbreakers(text, { ...P, cgpa: 7.2, acceptBond: false }, [2025, 2026], null);
    expect(d.map((x) => x.kind).sort()).toEqual(["backlogs", "batch", "bond", "cgpa"]);
    expect(d.find((x) => x.kind === "cgpa")?.blocking).toBe(true);
    expect(d.find((x) => x.kind === "batch")?.blocking).toBe(true);
    expect(d.find((x) => x.kind === "backlogs")?.blocking).toBe(false);
  });
});

describe("evaluateJob", () => {
  it("passes a real-looking fresher role", () => {
    const r = evaluateJob({ title: "Software Engineer - University Graduate", locations: ["Bengaluru, KA, IN"],
      description: "Open to 2026 and 2027 batch. 0-1 years of experience. Java, SQL.", postedAt: Date.now() }, P);
    expect(r.pass).toBe(true);
    expect(r.eligible).toBe("yes");
    expect(r.isNewGrad).toBe(true);
  });
  it("blocks a role that only takes 2025 grads", () => {
    const r = evaluateJob({ title: "Graduate Engineer Trainee", locations: ["Pune"], description: "Only 2025 batch pass outs.", postedAt: Date.now() }, P);
    expect(r.pass).toBe(false);
    expect(r.eligible).toBe("no");
  });
  it("blocks experienced roles hidden behind a plain title", () => {
    const r = evaluateJob({ title: "Software Engineer", locations: ["Hyderabad"], description: "Requires 4+ years of experience in C#.", postedAt: Date.now() }, P);
    expect(r.pass).toBe(false);
  });
});

describe("misc", () => {
  it("ghost, new-grad, workday dates, html", () => {
    expect(isGhostPosting("Talent Community - Engineering", Date.now())).toBe(true);
    expect(isGhostPosting("Software Engineer", Date.now() - 90 * 86400_000)).toBe(true);
    expect(isNewGradPosting("SDE", "Off-campus hiring for freshers")).toBe(true);
    const ref = 1_800_000_000_000;
    expect(parseWorkdayPostedOn("Posted Today", ref)).toBe(ref);
    expect(parseWorkdayPostedOn("Posted 4 Days Ago", ref)).toBe(ref - 4 * 86400_000);
    expect(parseWorkdayPostedOn("Posted 30+ Days Ago", ref)).toBe(ref - 31 * 86400_000);
    expect(htmlToText("&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Java&lt;/li&gt;&lt;/ul&gt;")).toBe("Hello & welcome\n\n• Java");
    expect(normalizeTitle("Software Engineer (Backend) - R173673")).toBe("software engineer");
    expect(slugVariants("Urban Company|urbancompany")[0]).toBe("urbancompany");
  });
  it("priority", () => {
    const a = { redMinFit: 70, yellowMinFit: 55 };
    expect(computePriority({ isContact: true, isNewGrad: false, fit: null, eligible: "unknown" }, a)).toBe("red");
    expect(computePriority({ isContact: true, isNewGrad: false, fit: 50, eligible: "yes" }, a)).toBe("white");
    expect(computePriority({ isContact: false, isNewGrad: false, fit: 60, eligible: "yes" }, a)).toBe("yellow");
    expect(computePriority({ isContact: true, isNewGrad: true, fit: 90, eligible: "no" }, a)).toBe("white");
  });
});

describe("ats", () => {
  const resume = `Asha Rao — asha@example.com — +91 90000 00000
EDUCATION  Example Institute of Technology, B.Tech CSE, 2023–2027
EXPERIENCE Acme Corp — built React + Next.js websites. Initech — Python, OCR, Linux automation.
PROJECTS PayLite — React, AWS S3/SES, Supabase PostgreSQL, FinBERT. SortBot — YOLOv8, Solidity.
SKILLS Java, Python, JavaScript, SQL, Git, Docker, REST APIs, Data Structures and Algorithms
` + "x".repeat(900);
  it("extracts skills and scores coverage", () => {
    expect(extractSkills("Strong in Java and Spring Boot; Kubernetes is a plus; REST APIs")).toEqual(expect.arrayContaining(["Java", "Spring Boot", "Kubernetes", "REST APIs"]));
    expect(extractSkills("rest of the team, express your ideas, spark joy")).toEqual([]);
    expect(resumeHasSkill(resume, "PostgreSQL")).toBe(true);
    expect(resumeHasSkill(resume, "k8s")).toBe(false);
    const parse = analyzeResumeText(resume, 1);
    expect(parse.score).toBeGreaterThan(80);
    const jd = skillsFromJd("Required: Java, SQL, REST APIs, Kubernetes. Preferred: Kafka, AWS");
    const r = scoreAts({ resumeText: resume, parse, mustSkills: jd.must, niceSkills: jd.nice, dealbreakers: [], profile: P });
    expect(r.mustMissing).toEqual(["Kubernetes"]);
    expect(r.niceMissing).toEqual(["Kafka"]);
    expect(r.verdict).toBe("Pass");
    const blocked = scoreAts({ resumeText: resume, parse, mustSkills: jd.must, niceSkills: [], dealbreakers: [{ kind: "batch", label: "Only 2025 batch", blocking: true }], profile: P });
    expect(blocked.verdict).toBe("Likely filtered");
  });
});

describe("real-world phrasing found in live postings", () => {
  it("state-only locations count as India", () => {
    expect(isIndiaLocation(["tamil nadu"])).toBe(true);
    expect(isIndiaLocation(["Bengaluru-VTP, India"])).toBe(true);
    expect(isIndiaLocation(["Remote - European Union"])).toBe(false);
  });
  it("experience written without the word 'experience'", () => {
    expect(extractMinExperience("Graduate in Engineering.\n• 8-12 years in Production planning")).toBe(8);
    expect(extractMinExperience("Experience required: 3 to 5+ years.")).toBe(3);
    expect(extractMinExperience("Career Level - IC4")).toBe(6);
    expect(extractMinExperience("Career Level - IC1")).toBe(0);
    expect(extractMinExperience("Founded 25 years ago, we serve 10M users.")).toBeNull();
    expect(extractMinExperience("5&#43; years".replace("&#43;", "+") + " of professional cloud engineering experience")).toBe(5);
  });
  it("live Oracle/Adobe/Microsoft senior roles are rejected even with plain titles", () => {
    const P2 = { ...P };
    expect(evaluateJob({ title: "Software Engineer", locations: ["BENGALURU, KARNATAKA, India"], description: "Experience required: 3 to 5+ years.", postedAt: Date.now() }, P2).pass).toBe(false);
    expect(evaluateJob({ title: "Software Engineer", locations: ["Hyderabad, TS, IN"], description: "Bachelor's Degree AND 4+ years technical engineering experience", postedAt: Date.now() }, P2).pass).toBe(false);
  });
});

describe("experience limit from Settings", () => {
  const job = (years: number) => ({ title: "Software Engineer", locations: ["Pune, India"], description: `Requires ${years}+ years of experience in Java.`, postedAt: Date.now() });
  it("defaults to 1 year: 1 is eligible, 2 is not", () => {
    expect(evaluateJob(job(1), P).eligible).toBe("yes");
    expect(evaluateJob(job(2), P).eligible).toBe("no");
  });
  it("a higher limit makes 2-year roles eligible and keeps them in your matches", () => {
    const r = evaluateJob(job(2), { ...P, maxExperienceYears: 2 });
    expect(r.eligible).toBe("yes");
    expect(r.pass).toBe(true);
    expect(r.dealbreakers.some((d) => d.kind === "experience")).toBe(false);
    expect(evaluateJob(job(3), { ...P, maxExperienceYears: 2 }).dealbreakers.find((d) => d.kind === "experience")?.label).toBe("Needs 3+ yrs");
  });
  it("a limit of 0 keeps only roles for freshers", () => {
    expect(evaluateJob(job(1), { ...P, maxExperienceYears: 0 }).eligible).toBe("no");
    expect(evaluateJob({ ...job(0), description: "0 years of experience needed. Freshers welcome." }, { ...P, maxExperienceYears: 0 }).eligible).toBe("yes");
  });
  it("an old saved profile without the setting behaves like 1 year", () => {
    const old = { ...P } as Partial<typeof P>;
    delete old.maxExperienceYears;
    expect(evaluateJob(job(2), old as typeof P).eligible).toBe("no");
    expect(evaluateJob(job(1), old as typeof P).eligible).toBe("yes");
  });
});

describe("extractMinExperience: more phrasings", () => {
  it("reads spelled-out numbers, decimals and months", () => {
    expect(extractMinExperience("Two years of experience in backend development")).toBe(2);
    expect(extractMinExperience("Proven track record of two or more years building services")).toBe(2);
    expect(extractMinExperience("You have 2 years of hands-on work with React")).toBe(2);
    expect(extractMinExperience("1.5 to 3 years of experience")).toBe(1.5);
    expect(extractMinExperience("Experience required: 24 months")).toBe(2);
    expect(extractMinExperience("Three to five years of experience")).toBe(3);
  });
});

describe("requirements read like a person would", () => {
  it("ignores preferred years and takes the highest required", () => {
    const amazon = "Basic qualifications:\n- 2+ years of data scientist experience\n- 3+ years of SQL experience\n\nPreferred qualifications:\n- 5+ years of people management experience";
    expect(extractMinExperience(amazon)).toBe(3);
    expect(extractMinExperience("Basic qualifications:\n- Bachelor's degree\n\nPreferred qualifications:\n- 3+ years of project management experience")).toBeNull();
    expect(extractMinExperience("Basic qualifications:\n- 6+ months of customer service experience")).toBe(0.5);
  });
  it("takes the easiest alternative", () => {
    const ms = "Required/Minimum Qualifications\n· Min. 2 years technical experience in software engineering.\n· OR Bachelor's Degree in Computer Science AND 1+ year(s) technical experience in software engineering";
    expect(extractMinExperience(ms)).toBe(1);
    expect(extractMinExperience("- Bachelor's degree, or 3+ years of professional or military experience")).toBeNull();
    expect(extractMinExperience("- 10+ years of data center operations, or 5+ years of relevant discipline work experience")).toBe(5);
  });
  it("treats an Indian 'Preferred candidate profile' as the requirements", () => {
    expect(extractMinExperience("Preferred candidate profile\n• Graduate in Finance.\n• 2-7 years of experience in mutual fund sales.")).toBe(2);
    expect(extractMinExperience("Preferred skills and qualifications\n• 2+ years in procurement in a fast-paced environment.")).toBe(2);
  });
  it("skips company history and domain preferences", () => {
    expect(extractMinExperience("Amazon has spent more than 25 years inventing on behalf of customers.\n- 3+ years of program management experience")).toBe(3);
    expect(extractMinExperience("• Overall experience of 3+ yrs in product management (consumer internet space is preferred).")).toBe(3);
    expect(extractMinExperience("• Experience: 1 - 2 years as content creator")).toBe(1);
  });
  it("flags branch-only postings and real bonds only", () => {
    expect(branchOnly("Qualifications: B.E/B.Tech in EEE/ECE/E&I with 60% aggregate")).toBe("EEE/ECE/E&I");
    expect(branchOnly("Bachelor's degree in Electrical Engineering, Mechanical Engineering, or a related field")).toBeNull();
    expect(branchOnly("B.Tech in CSE/ECE/EEE")).toBeNull();
    const p = { ...DEFAULT_PROFILE, acceptBond: false };
    expect(extractDealbreakers("Support development of Master Service Agreements.", p, [], null).some((d) => d.kind === "bond")).toBe(false);
    expect(extractDealbreakers("Selected candidates must sign a 2 year service bond.", p, [], null).some((d) => d.kind === "bond")).toBe(true);
    expect(extractDealbreakers("design the required data assets for programs", p, [], null).some((d) => d.kind === "degree")).toBe(false);
  });
});
