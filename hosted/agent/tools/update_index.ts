import { defineTool } from "eve/tools";
import { z } from "zod";
import { chatContext, workspaceFor } from "../lib/context";
import { updateIndexFile } from "../lib/pm/ops";

export default defineTool({
  description:
    "Add or update rows in INDEX.md, the catalogue of every reference (date, title + link, category, who added it, one-line summary). By default the index is pm/INDEX.md; if the PM told you to work inside a subfolder (e.g. pm/hub-test), pass index_folder so the index lives there. Call it after every save. Rows are matched by path, so calling it again updates a row.",
  inputSchema: z.object({
    entries: z
      .array(
        z.object({
          path: z.string().describe('Repo path of the reference, e.g. "pm/meetings/2026-12-09-kickoff.md"'),
          title: z.string(),
          summary: z.string().describe("One line, plain language"),
          date: z.string().optional(),
          category: z.string().optional(),
        }),
      )
      .min(1),
    index_folder: z.string().optional().describe('Folder under pm/ that holds INDEX.md, e.g. "hub-test". Omit for pm/INDEX.md.'),
    remove_paths: z.array(z.string()).optional().describe("Repo paths whose rows should be removed (file deleted or moved)"),
  }),
  label: { start: ({ index_folder }) => `Update ${["pm", index_folder].filter(Boolean).join("/")}/INDEX.md` },
  async execute({ entries, index_folder, remove_paths }, ctx) {
    const c = await chatContext(ctx.session);
    const rel = await updateIndexFile(workspaceFor(c), index_folder ?? "", entries, c.addedBy, remove_paths);
    return `Updated ${rel} (${entries.length} ${entries.length === 1 ? "entry" : "entries"})`;
  },
});
