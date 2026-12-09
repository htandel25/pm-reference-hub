import { defineTool } from "eve/tools";
import { z } from "zod";
import { chatContext, workspaceFor } from "../lib/context";
import { movePmFile } from "../lib/pm/ops";

export default defineTool({
  description: "Move or rename a file inside pm/ (for re-filing). Both paths must be under pm/. Remember to update the index afterwards.",
  inputSchema: z.object({
    from: z.string(),
    to: z.string().describe("New repo path under pm/"),
  }),
  label: { start: ({ from, to }) => `Move ${from} to ${to}` },
  async execute({ from, to }, ctx) {
    const c = await chatContext(ctx.session);
    const r = await movePmFile(workspaceFor(c), from, to);
    return `Moved ${r.from} to ${r.to}`;
  },
});
