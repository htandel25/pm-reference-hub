import { describe, expect, it } from "vitest";
import { linkFromIndex, parseIndex, upsertIndex, type IndexEntry } from "../agent/lib/pm/pm-index";
import { MemoryWorkspace } from "../agent/lib/pm/workspace";
import { movePmFile, saveReference, searchPm, updateIndexFile, writeNote } from "../agent/lib/pm/ops";

const e = (o: Partial<IndexEntry>): IndexEntry => ({
  date: "2026-12-09",
  title: "Kickoff",
  link: "meetings/2026-12-09-kickoff.md",
  category: "meetings",
  addedBy: "Harsh",
  summary: "Kickoff with the client",
  ...o,
});
const text = (ws: MemoryWorkspace, p: string) => new TextDecoder().decode(ws.files.get(p));

describe("INDEX.md updates", () => {
  it("creates an index with a header and a table", () => {
    const md = upsertIndex("", [e({})]);
    expect(md).toContain("# PM reference index");
    expect(md).toContain("| Date | Reference | Category | Added by | Summary |");
    expect(md).toContain("| 2026-12-09 | [Kickoff](meetings/2026-12-09-kickoff.md) | meetings | Harsh | Kickoff with the client |");
  });

  it("updates a row in place instead of duplicating it, keeping who added it", () => {
    let md = upsertIndex("", [e({})]);
    md = upsertIndex(md, [e({ summary: "Updated summary", addedBy: "Someone else" })]);
    expect(md.match(/2026-12-09-kickoff\.md/g)).toHaveLength(1);
    expect(md).toContain("Updated summary");
    expect(md).toContain("| Harsh |");
  });

  it("sorts newest first and keeps other rows untouched", () => {
    let md = upsertIndex("", [e({ date: "2026-11-01", title: "SOW", link: "sows/2026-11-01-sow.pdf", category: "sows" })]);
    md = upsertIndex(md, [e({})]);
    expect(parseIndex(md).entries.map((r) => r.title)).toEqual(["Kickoff", "SOW"]);
  });

  it("escapes pipes and newlines and survives a round trip", () => {
    const md = upsertIndex("", [e({ summary: "A | B\nC", title: "Notes [draft]", link: "notes/a b.md" })]);
    expect(md).toContain("A \\| B C");
    const back = parseIndex(md).entries[0];
    expect(back.summary).toBe("A | B C");
    expect(back.link).toBe("notes/a b.md");
    expect(md).toContain("(notes/a%20b.md)");
  });

  it("keeps a hand-written preamble and removes rows", () => {
    const start = "# Our refs\n\nHand-written intro.\n";
    let md = upsertIndex(start, [e({}), e({ link: "x.md", title: "X" })]);
    expect(md.startsWith("# Our refs\n\nHand-written intro.")).toBe(true);
    md = upsertIndex(md, [], ["x.md"]);
    expect(md).not.toContain("(x.md)");
  });

  it("links relative to the index folder", () => {
    expect(linkFromIndex("pm/INDEX.md", "pm/briefs/a.pdf")).toBe("briefs/a.pdf");
    expect(linkFromIndex("pm/hub-test/INDEX.md", "pm/hub-test/meetings/a.md")).toBe("meetings/a.md");
  });
});

describe("PM tools on a workspace", () => {
  it("files an original, a summary next to it and an index row in the subfolder root", async () => {
    const ws = new MemoryWorkspace();
    const orig = await saveReference(ws, { name: "Brief.PDF", bytes: new Uint8Array([1, 2, 3]) }, { folder: "hub-test/briefs", title: "Client brief", date: "2026-12-09" });
    expect(orig).toBe("pm/hub-test/briefs/2026-12-09-client-brief.pdf");
    const again = await saveReference(ws, { name: "Brief.pdf", bytes: new Uint8Array([4]) }, { folder: "hub-test/briefs", title: "Client brief", date: "2026-12-09" });
    expect(again).toBe("pm/hub-test/briefs/2026-12-09-client-brief-2.pdf");
    const sum = await writeNote(ws, { content: "# Client brief\n\n## Key points\n- Footer redesign", summary_of: orig });
    expect(sum.path).toBe("pm/hub-test/briefs/2026-12-09-client-brief.md");
    const note = await writeNote(ws, { content: "# Standup", folder: "hub-test/meetings", title: "Standup", date: "2026-12-08" });
    expect(note.path).toBe("pm/hub-test/meetings/2026-12-08-standup.md");
    const idx = await updateIndexFile(ws, "hub-test", [{ path: orig, title: "Client brief", summary: "Footer redesign brief", date: "2026-12-09" }], "Harsh");
    expect(idx).toBe("pm/hub-test/INDEX.md");
    expect(text(ws, idx)).toContain("[Client brief](briefs/2026-12-09-client-brief.pdf) | briefs | Harsh | Footer redesign brief");
    expect(await searchPm(ws, "footer")).toContain("pm/hub-test/briefs/2026-12-09-client-brief.md:4: - Footer redesign");
    expect(await searchPm(ws, "", "hub-test")).toContain("5 file(s) under pm/hub-test/");
    expect(await searchPm(ws, "nothing-like-this")).toMatch(/No matches/);
  });

  it("writes a summary of a markdown original as -summary.md and replaces files in place", async () => {
    const ws = new MemoryWorkspace();
    await ws.write("pm/notes/a.md", "x");
    expect((await writeNote(ws, { content: "s", summary_of: "notes/a.md" })).path).toBe("pm/notes/a-summary.md");
    const r = await writeNote(ws, { content: "y", replace_path: "pm/notes/a.md" });
    expect(r).toEqual({ path: "pm/notes/a.md", replaced: true });
    expect(text(ws, "pm/notes/a.md")).toBe("y\n");
  });

  it("moves files inside pm/", async () => {
    const ws = new MemoryWorkspace();
    await ws.write("pm/inbox/a.md", "x");
    expect(await movePmFile(ws, "inbox/a.md", "pm/meetings/a.md")).toEqual({ from: "pm/inbox/a.md", to: "pm/meetings/a.md" });
    expect(ws.files.has("pm/inbox/a.md")).toBe(false);
    await expect(movePmFile(ws, "pm/missing.md", "pm/x.md")).rejects.toThrow(/doesn't exist/);
  });
});
