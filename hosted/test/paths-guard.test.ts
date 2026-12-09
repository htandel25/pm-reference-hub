import { describe, expect, it } from "vitest";
import {
  checkPmWrite,
  cleanExtension,
  cleanFolder,
  datedFileName,
  isoDate,
  normalizeRepoPath,
  parseGitHubRepo,
  slugify,
  uniquePath,
} from "../agent/lib/pm/paths";
import { MemoryWorkspace } from "../agent/lib/pm/workspace";
import { movePmFile, saveReference, updateIndexFile, writeNote } from "../agent/lib/pm/ops";

describe("path cleaning", () => {
  it("slugifies titles", () => {
    expect(slugify("Kick-off: Acme / Q1!")).toBe("kick-off-acme-q1");
    expect(slugify("  Café déjà vu  ")).toBe("cafe-deja-vu");
    expect(slugify("Client's feedback — v2")).toBe("clients-feedback-v2");
    expect(slugify("!!!")).toBe("untitled");
    expect(slugify("a".repeat(100)).length).toBeLessThanOrEqual(60);
    expect(slugify("one two three four five six seven eight nine ten eleven twelve thirteen")).not.toMatch(/-$/);
  });

  it("cleans extensions", () => {
    expect(cleanExtension(".PDF")).toBe(".pdf");
    expect(cleanExtension("docx")).toBe(".docx");
    expect(cleanExtension(".tar.gz")).toBe(".gz");
    expect(cleanExtension(".bad ext")).toBe("");
  });

  it("builds dated names without repeating the date", () => {
    expect(datedFileName("Kickoff meeting", ".md", "2026-12-09")).toBe("2026-12-09-kickoff-meeting.md");
    expect(datedFileName("2026-12-09 Kickoff", "md", "2026-12-09")).toBe("2026-12-09-kickoff.md");
    expect(datedFileName("SOW", ".PDF", new Date(Date.UTC(2026, 0, 5)))).toBe("2026-01-05-sow.pdf");
  });

  it("parses dates", () => {
    expect(isoDate("2026-12-09T10:00:00Z")).toBe("2026-12-09");
    expect(isoDate("not a date")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("cleans folders and strips traversal", () => {
    expect(cleanFolder("Meetings/Client Calls")).toBe("meetings/client-calls");
    expect(cleanFolder("pm/briefs")).toBe("briefs");
    expect(cleanFolder("../../etc")).toBe("etc");
    expect(cleanFolder("hub-test\\meetings")).toBe("hub-test/meetings");
    expect(cleanFolder("")).toBe("");
  });

  it("normalises repo paths", () => {
    expect(normalizeRepoPath("./pm//a/../b.md")).toBe("pm/b.md");
    expect(normalizeRepoPath("pm\\x.md")).toBe("pm/x.md");
    expect(normalizeRepoPath("../x")).toBeNull();
  });

  it("never overwrites", () => {
    const taken = new Set(["pm/a.md", "pm/a-2.md"]);
    expect(uniquePath("pm/a.md", (p) => taken.has(p))).toBe("pm/a-3.md");
    expect(uniquePath("pm/b.md", (p) => taken.has(p))).toBe("pm/b.md");
    expect(uniquePath("pm/dir.v2/noext", (p) => p === "pm/dir.v2/noext")).toBe("pm/dir.v2/noext-2");
  });

  it("parses GitHub links", () => {
    expect(parseGitHubRepo("https://github.com/ai-agent-hztl/ta-horizontal")).toEqual({ owner: "ai-agent-hztl", repo: "ta-horizontal" });
    expect(parseGitHubRepo("https://github.com/o/r.git")).toEqual({ owner: "o", repo: "r" });
    expect(parseGitHubRepo("github.com/o/r/tree/main/pm")).toEqual({ owner: "o", repo: "r" });
    expect(parseGitHubRepo("git@github.com:o/r.git")).toEqual({ owner: "o", repo: "r" });
    expect(parseGitHubRepo("o/r")).toEqual({ owner: "o", repo: "r" });
    expect(parseGitHubRepo("https://gitlab.com/o/r")).toBeNull();
    expect(parseGitHubRepo("not a link")).toBeNull();
  });
});

describe("pm/-only write guard", () => {
  it("allows files inside pm/", () => {
    expect(checkPmWrite("pm/meetings/2026-12-09-kickoff.md")).toEqual({ allowed: true, path: "pm/meetings/2026-12-09-kickoff.md" });
    expect(checkPmWrite("pm/new-folder/x.md").allowed).toBe(true);
    expect(checkPmWrite("./pm/INDEX.md").path).toBe("pm/INDEX.md");
    expect(checkPmWrite("PM/meetings/x.md").path).toBe("pm/meetings/x.md");
    expect(checkPmWrite("pm\\hub-test\\a.md").path).toBe("pm/hub-test/a.md");
  });

  it("refuses files outside pm/", () => {
    for (const p of ["README.md", "src/index.ts", "pmx/notes.md", "pm-notes.md", ".github/workflows/ci.yml", "../outside.md", "/etc/passwd", "C:/x.md", "~/x.md", "/drive/repo/pm/a.md"]) {
      const r = checkPmWrite(p);
      expect(r.allowed, p).toBe(false);
      expect(r.reason).toMatch(/only write inside the pm\/ folder/);
    }
  });

  it("refuses the pm folder itself and traversal out of it", () => {
    expect(checkPmWrite("pm").allowed).toBe(false);
    expect(checkPmWrite("pm/").allowed).toBe(false);
    expect(checkPmWrite("pm/../README.md").allowed).toBe(false);
    expect(checkPmWrite("pm/meetings/../../src/a.ts").allowed).toBe(false);
  });

  it("refuses .git even inside pm, and empty or odd input", () => {
    expect(checkPmWrite("pm/.git/config").reason).toMatch(/\.git/);
    expect(checkPmWrite("").allowed).toBe(false);
    expect(checkPmWrite("pm/a\0b").allowed).toBe(false);
    expect(checkPmWrite("pm/a\nb").allowed).toBe(false);
    expect(checkPmWrite(`pm/${"a/".repeat(250)}x.md`).allowed).toBe(false);
  });

  it("is enforced by the workspace itself, whatever the caller asks", async () => {
    const ws = new MemoryWorkspace();
    await expect(ws.write("README.md", "x")).rejects.toThrow(/only write inside the pm\/ folder/);
    await expect(ws.write("pm/../.github/workflows/x.yml", "x")).rejects.toThrow();
    await expect(ws.remove("src/index.ts")).rejects.toThrow();
    expect(ws.files.size).toBe(0);
    expect(await ws.write("pm/hub-test/a.md", "ok")).toBe("pm/hub-test/a.md");
  });

  it("keeps the PM tools inside pm/ even with hostile arguments", async () => {
    const ws = new MemoryWorkspace();
    const bytes = new TextEncoder().encode("pdf");
    expect(await saveReference(ws, { name: "SOW.PDF", bytes }, { folder: "../../src", title: "SOW", date: "2026-12-09" })).toBe("pm/src/2026-12-09-sow.pdf");
    await expect(writeNote(ws, { content: "x", replace_path: "../README.md" })).rejects.toThrow();
    await expect(writeNote(ws, { content: "x", summary_of: "pm/../../etc/passwd" })).rejects.toThrow();
    await expect(movePmFile(ws, "pm/src/2026-12-09-sow.pdf", "../../app/x.pdf")).rejects.toThrow();
    expect(await updateIndexFile(ws, "../..", [{ path: "pm/a.md", title: "A", summary: "s" }], "Harsh")).toBe("pm/INDEX.md");
    expect([...ws.files.keys()].every((p) => p.startsWith("pm/"))).toBe(true);
  });
});

import { attachmentPath } from "../agent/lib/attachments";

describe("attachment paths", () => {
  it("accepts the label path, absolute or relative", () => {
    expect(attachmentPath("/workspace/.eve/attachments/ab12/notes.docx")).toBe(".eve/attachments/ab12/notes.docx");
    expect(attachmentPath(".eve/attachments/ab12/a b.pdf")).toBe(".eve/attachments/ab12/a b.pdf");
  });
  it("refuses anything outside the attachments folder", () => {
    expect(attachmentPath("/etc/passwd")).toBeNull();
    expect(attachmentPath("/workspace/.eve/attachments/../../secrets")).toBeNull();
    expect(attachmentPath(".eve/attachments/x/../../y")).toBeNull();
  });
});
