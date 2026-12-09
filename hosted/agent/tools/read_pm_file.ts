import { defineTool } from "eve/tools";
import { z } from "zod";
import { chatContext, workspaceFor } from "../lib/context";
import { extractText } from "../lib/pm/extract";
import { checkPmWrite, pmRelative } from "../lib/pm/paths";

export default defineTool({
  description: "Read a file that is already filed under pm/ (markdown, text, docx, xlsx, eml, html). Use it to quote and cite what is filed.",
  inputSchema: z.object({ path: z.string().describe('Repo path, e.g. "pm/meetings/2026-12-09-kickoff.md"') }),
  label: { start: ({ path }) => `Read ${path}` },
  async execute({ path }, ctx) {
    const c = await chatContext(ctx.session);
    const g = checkPmWrite(pmRelative(path));
    if (!g.allowed || !g.path) throw new Error(g.reason);
    const bytes = await workspaceFor(c).read(g.path);
    if (!bytes) throw new Error(`${g.path} doesn't exist. Use search_pm to find the right path.`);
    const r = await extractText(g.path, bytes);
    if (r.kind === "text") return `${g.path}${r.truncated ? " (truncated)" : ""}:\n\n${r.text}`;
    return `${g.path} is a ${g.path.split(".").pop()} file (${bytes.length} bytes); its text can't be shown here. Rely on its summary next to it.`;
  },
});
