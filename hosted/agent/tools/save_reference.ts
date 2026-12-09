import { defineTool } from "eve/tools";
import { z } from "zod";
import { readAttachment } from "../lib/attachments";
import { chatContext, workspaceFor } from "../lib/context";
import { saveReference } from "../lib/pm/ops";

export default defineTool({
  description:
    "Save an attached original file into pm/<folder>/ with a clean dated name (YYYY-MM-DD-short-title.ext). Never overwrites: adds -2, -3… if the name is taken. Returns the saved repo path. Only writes inside pm/.",
  inputSchema: z.object({
    attachment_path: z.string().describe('Path from the "Attached file" label'),
    folder: z.string().describe('Folder under pm/, e.g. "briefs", "meetings", "client-feedback", or "hub-test/meetings"'),
    title: z.string().describe('Short human title used for the file name, e.g. "Statement of work v2"'),
    date: z.string().optional().describe("YYYY-MM-DD the document is about (meeting date, sent date). Defaults to today."),
  }),
  label: { start: ({ folder, title }) => `File “${title}” in pm/${folder}` },
  async execute({ attachment_path, folder, title, date }, ctx) {
    const c = await chatContext(ctx.session);
    const file = await readAttachment(await ctx.getSandbox(), attachment_path, ctx.abortSignal);
    const saved = await saveReference(workspaceFor(c), { name: file.name, bytes: file.bytes }, { folder, title, date });
    return `Saved ${saved}`;
  },
});
