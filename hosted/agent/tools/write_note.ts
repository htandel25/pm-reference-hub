import { defineTool } from "eve/tools";
import { z } from "zod";
import { chatContext, workspaceFor } from "../lib/context";
import { writeNote } from "../lib/pm/ops";

export default defineTool({
  description:
    "Write a markdown file under pm/. Use it for pasted meeting notes, decisions, link cards and for the short summary that sits next to an original document (pass summary_of). To edit an existing file pass replace_path. Only writes inside pm/.",
  inputSchema: z.object({
    content: z.string().describe("Full markdown content"),
    folder: z.string().optional().describe('Folder under pm/ for a new note, e.g. "meetings"'),
    title: z.string().optional().describe("Short title used for the dated file name"),
    date: z.string().optional().describe("YYYY-MM-DD; defaults to today"),
    summary_of: z
      .string()
      .optional()
      .describe('Repo path of the original this summarises, e.g. "pm/briefs/2026-12-09-sow.pdf"; the note is saved next to it with the same name and .md'),
    replace_path: z.string().optional().describe("Repo path of an existing file under pm/ to overwrite"),
  }),
  label: { start: (i) => (i.replace_path ? `Update ${i.replace_path}` : i.summary_of ? `Summarise ${i.summary_of}` : `Write note “${i.title ?? "note"}” in pm/${i.folder ?? ""}`) },
  async execute(input, ctx) {
    const c = await chatContext(ctx.session);
    const r = await writeNote(workspaceFor(c), input);
    return `${r.replaced ? "Updated" : "Wrote"} ${r.path}`;
  },
});
