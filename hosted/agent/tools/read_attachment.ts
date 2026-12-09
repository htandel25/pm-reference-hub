import { defineTool } from "eve/tools";
import { z } from "zod";
import { readAttachment } from "../lib/attachments";
import { extractText } from "../lib/pm/extract";

export default defineTool({
  description:
    "Read the text of a file the PM attached (docx, xlsx, eml, txt, csv, html, md…). Pass the path from its \"Attached file\" label. For PDFs and images it tells you to use read_file on the same path instead.",
  inputSchema: z.object({
    attachment_path: z.string().describe('Path from the "Attached file" label, e.g. /workspace/.eve/attachments/ab12/notes.docx'),
  }),
  label: { start: ({ attachment_path }) => `Read ${attachment_path.split("/").pop()}` },
  async execute({ attachment_path }, ctx) {
    const file = await readAttachment(await ctx.getSandbox(), attachment_path, ctx.abortSignal);
    const r = await extractText(file.name, file.bytes);
    if (r.kind === "text") return `Text of ${file.name}${r.truncated ? " (truncated)" : ""}:\n\n${r.text}`;
    if (r.kind === "use-read-file") return `${r.reason} Path: /workspace/${file.path}`;
    return r.reason;
  },
});
